"use client";

import { COVER_ART, type Todo } from "@thirdeye/contract";
import type { FileRef } from "@thirdeye/contract/chat";
import type { Thumb as ThumbData } from "@thirdeye/contract/live";
import { type ClipboardEvent, useRef, useState } from "react";
import { api, errorMessage } from "@/lib/api";
import { thumbOf } from "@/lib/cover";
import { uploadFile } from "@/lib/upload";
import { ImageIcon, SparkIcon } from "../icons";
import { Thumb } from "../Thumb";
import { useToast } from "../Toast";
import { Spinner } from "../ui";

const MAX_SIDE = 1600;

/** Shrinks a picture in the browser, so phone photos upload fast. */
async function shrink(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.86));
  return blob ? new File([blob], file.name, { type: blob.type }) : file;
}

/** Upload a picture for a to-do's card. */
export function useCoverUpload(onThumb: (thumb: ThumbData) => void) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  async function upload(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) return toast({ message: "That isn't a picture.", tone: "error" });
    setBusy(true);
    try {
      const saved: FileRef = await uploadFile(await shrink(file));
      onThumb({ kind: "image", url: saved.url });
    } catch (error) {
      toast({ message: `Picture not saved. ${errorMessage(error)}`, tone: "error" });
    } finally {
      setBusy(false);
    }
  }
  return { busy, upload };
}

export const pastedImage = (event: ClipboardEvent) => [...event.clipboardData.files].find((file) => file.type.startsWith("image/"));

/** Pick what a to-do's card shows: let 3rdEye choose, a built-in scene, your own picture, or one made for it. */
export function CoverPicker({
  todo,
  onPick,
  onUpload,
  busy,
  canMake = false,
}: {
  todo: Todo;
  /** null = let 3rdEye choose. */
  onPick: (thumb: ThumbData | null) => void;
  onUpload: (file?: File) => void;
  busy: boolean;
  /** A model that makes pictures is connected. */
  canMake?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const [making, setMaking] = useState(false);
  const current = thumbOf(todo);

  async function make() {
    setMaking(true);
    try {
      await api(`/todos/${encodeURIComponent(todo.id)}/picture`, { method: "POST" });
    } catch (error) {
      toast({ message: `No picture yet. ${errorMessage(error)}`, tone: "error" });
    } finally {
      setMaking(false);
    }
  }

  return (
    <div className="p-1.5">
      <div className="mb-2 grid grid-cols-2 gap-1.5">
        <button type="button" className="btn px-3" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? <Spinner /> : <ImageIcon width={18} height={18} />} My picture
        </button>
        {canMake ? (
          <button type="button" className="btn px-3" disabled={making} onClick={() => void make()}>
            {making ? <Spinner /> : <SparkIcon width={18} height={18} />} {making ? "Making it" : "Make one"}
          </button>
        ) : (
          <button type="button" className="btn px-3" onClick={() => onPick(null)}>
            Choose for me
          </button>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(event) => {
          onUpload(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      <div className="grid grid-cols-4 gap-1.5">
        {COVER_ART.map((art) => (
          <button
            key={art}
            type="button"
            title={art}
            aria-label={`Picture: ${art}`}
            aria-pressed={current.kind === "art" && current.name === art}
            onClick={() => onPick({ kind: "art", name: art })}
            className="relative isolate aspect-[4/3] overflow-hidden rounded-xl ring-offset-2 ring-offset-solid aria-pressed:ring-2 aria-pressed:ring-accent"
          >
            <Thumb thumb={{ kind: "art", name: art }} />
          </button>
        ))}
      </div>
    </div>
  );
}
