"use client";

import { COVER_ART, type Todo } from "@thirdeye/contract";
import { type ClipboardEvent, useRef, useState } from "react";
import { api, errorMessage } from "@/lib/api";
import { artCover, coverOf } from "@/lib/cover";
import { ImageIcon } from "../icons";
import { useToast } from "../Toast";
import { Spinner } from "../ui";

const MAX_SIDE = 1280;

/** Shrinks a picture in the browser, so phone photos upload fast. */
async function shrink(file: File): Promise<{ mime: string; data: string }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const url = canvas.toDataURL("image/webp", 0.85);
  // Browsers that can't write webp answer with png.
  const [head, data] = url.split(",") as [string, string];
  return { mime: /data:([^;]+)/.exec(head)![1]!, data };
}

export function useCoverUpload(onCover: (cover: string) => void) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  async function upload(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) return toast({ message: "That isn't a picture.", tone: "error" });
    setBusy(true);
    try {
      const { url } = await api<{ url: string }>("/files", { method: "POST", body: await shrink(file) });
      onCover(url);
    } catch (error) {
      toast({ message: `Picture not saved. ${errorMessage(error)}`, tone: "error" });
    } finally {
      setBusy(false);
    }
  }
  return { busy, upload };
}

export const pastedImage = (event: ClipboardEvent) => [...event.clipboardData.files].find((file) => file.type.startsWith("image/"));

/** Pick an illustration or use your own picture. */
export function CoverPicker({ todo, onPick, onUpload, busy }: { todo: Todo; onPick: (cover: string) => void; onUpload: (file?: File) => void; busy: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const current = coverOf(todo).art;
  return (
    <div className="p-1.5">
      <button type="button" className="btn mb-2 w-full" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? <Spinner /> : <ImageIcon width={18} height={18} />} Use my own picture
      </button>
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
      <div className="grid grid-cols-5 gap-1.5">
        {COVER_ART.map((art) => (
          <button
            key={art}
            type="button"
            title={art}
            aria-label={`Picture: ${art}`}
            aria-pressed={current === art}
            onClick={() => onPick(`art:${art}`)}
            className={`overflow-hidden rounded-xl border-2 ${current === art ? "border-accent" : "border-transparent"}`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={artCover(art).src} alt="" loading="lazy" className="aspect-square w-full object-cover" />
          </button>
        ))}
      </div>
    </div>
  );
}
