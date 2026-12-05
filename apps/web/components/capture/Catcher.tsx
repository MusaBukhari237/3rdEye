"use client";

import type { AgentsState } from "@thirdeye/contract/agents";
import type { FileRef } from "@thirdeye/contract/chat";
import Link from "next/link";
import { type ClipboardEvent, type DragEvent, useRef, useState } from "react";
import useSWR from "swr";
import { errorMessage } from "@/lib/api";
import type { Captures } from "@/lib/captures";
import { formatSeconds, recordingName, useRecorder } from "@/lib/recorder";
import { uploadFile } from "@/lib/upload";
import { CheckIcon, ClipIcon, CloseIcon, MicIcon, NoteIcon, PauseIcon, PlayIcon, SendIcon } from "../icons";
import { Levels } from "../shell/Voice";
import { useToast } from "../Toast";
import { Spinner } from "../ui";

interface Attached {
  key: number;
  name: string;
  share: number;
  ref?: FileRef;
  preview?: string;
}

/** One big place for anything: words, your voice, pictures, files, links. */
export function Catcher({ captures }: { captures: Captures }) {
  const toast = useToast();
  const recorder = useRecorder();
  const agents = useSWR<AgentsState>("/agents");
  const [text, setText] = useState("");
  const [files, setFiles] = useState<Attached[]>([]);
  const [sending, setSending] = useState(false);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const nextKey = useRef(0);

  const recording = recorder.state === "on" || recorder.state === "paused";
  const ready = (text.trim() !== "" || files.length > 0) && files.every((file) => file.ref) && !sending;

  function attach(list: Iterable<File>) {
    for (const file of list) {
      const key = nextKey.current++;
      const change = (patch: Partial<Attached>) => setFiles((all) => all.map((item) => (item.key === key ? { ...item, ...patch } : item)));
      const preview = file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined;
      setFiles((all) => [...all, { key, name: file.name, share: 0, preview }]);
      uploadFile(file, { onProgress: (share) => change({ share }) })
        .then((ref) => change({ ref }))
        .catch((error) => {
          setFiles((all) => all.filter((item) => item.key !== key));
          toast({ message: `${file.name} wasn't added. ${errorMessage(error)}`, tone: "error" });
        });
    }
  }

  async function send(extra: string[] = []) {
    setSending(true);
    const saved = await captures.add({ content: text.trim(), files: [...files.flatMap((file) => file.ref?.id ?? []), ...extra], from: "app" });
    setSending(false);
    if (!saved) return; // what you put in stays, so nothing is lost
    for (const file of files) if (file.preview) URL.revokeObjectURL(file.preview);
    setText("");
    setFiles([]);
    area.current?.focus();
  }

  async function finish() {
    const sound = await recorder.stop();
    if (!sound) return;
    const name = recordingName(sound.blob);
    setSending(true);
    try {
      await send([(await uploadFile(sound.blob, { name })).id]);
    } catch (error) {
      setSending(false);
      // Keep it as an attachment, so it can be sent again.
      attach([new File([sound.blob], name, { type: sound.blob.type })]);
      toast({ message: `Not saved yet. ${errorMessage(error)}`, tone: "error" });
    }
  }

  function drop(event: DragEvent) {
    event.preventDefault();
    setOver(false);
    if (event.dataTransfer.files.length) attach(event.dataTransfer.files);
    else setText((old) => [old, event.dataTransfer.getData("text/plain")].filter(Boolean).join("\n"));
  }

  function paste(event: ClipboardEvent) {
    if (!event.clipboardData.files.length) return;
    event.preventDefault();
    attach(event.clipboardData.files);
  }

  return (
    <section
      aria-label="New capture"
      className="catcher card rise"
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget as Node) && setOver(false)}
      onDrop={drop}
    >
      {recording ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4">
          <p className="num text-6xl font-medium">{formatSeconds(recorder.seconds)}</p>
          <Levels levels={recorder.levels} className="h-16 w-full max-w-md text-[#ff3355]" />
          <p className="text-muted">{recorder.state === "paused" ? "Paused" : "Just talk. 3rdEye works out the rest."}</p>
        </div>
      ) : (
        <textarea
          ref={area}
          className="min-h-32 w-full flex-1 resize-none bg-transparent p-2 text-2xl! leading-snug outline-none placeholder:text-muted/80"
          placeholder="What's on your mind?"
          aria-label="What's on your mind?"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onPaste={paste}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (ready) void send();
          }}
        />
      )}

      {files.length > 0 && !recording && (
        <ul className="mb-3 flex flex-wrap gap-2">
          {files.map((file) => (
            <li key={file.key} className="tile relative flex h-16 items-center gap-2 overflow-hidden pr-1">
              {file.preview ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={file.preview} alt="" className="h-full w-20 object-cover" />
              ) : (
                <NoteIcon className="ml-3 shrink-0 text-muted" />
              )}
              <span className="max-w-36 truncate text-sm">{file.name}</span>
              <button type="button" className="icon-btn size-9" aria-label={`Remove ${file.name}`} onClick={() => setFiles((all) => all.filter((item) => item.key !== file.key))}>
                <CloseIcon width={15} height={15} />
              </button>
              {!file.ref && <span className="absolute inset-x-0 bottom-0 h-1 origin-left bg-accent transition-transform" style={{ transform: `scaleX(${file.share})` }} />}
            </li>
          ))}
        </ul>
      )}

      <div className="grid grid-cols-[1fr_auto_1fr] items-center">
        {recording ? (
          <button type="button" className="btn btn-quiet justify-self-start" onClick={recorder.cancel}>
            Throw away
          </button>
        ) : (
          <button type="button" className="icon-btn size-12" aria-label="Add pictures or files" title="Add pictures or files" onClick={() => input.current?.click()}>
            <ClipIcon />
          </button>
        )}
        <input
          ref={input}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            attach([...(event.target.files ?? [])]);
            event.target.value = "";
          }}
        />
        <button
          type="button"
          className="mic"
          data-on={recording ? "" : undefined}
          disabled={sending || recorder.state === "starting"}
          aria-label={recording ? "Done talking" : "Record your voice"}
          title={recording ? "Done" : "Record your voice"}
          onClick={() => (recording ? void finish() : void recorder.start())}
        >
          {sending ? <Spinner className="size-7" /> : recording ? <CheckIcon width={34} height={34} strokeWidth={2.6} /> : <MicIcon width={34} height={34} />}
        </button>
        {recording ? (
          <button type="button" className="btn justify-self-end" onClick={recorder.pause}>
            {recorder.state === "paused" ? <PlayIcon width={16} height={16} /> : <PauseIcon width={16} height={16} />}
            {recorder.state === "paused" ? "Go on" : "Pause"}
          </button>
        ) : (
          <button type="button" className="btn btn-primary size-12 justify-self-end px-0" disabled={!ready} aria-label="Save" title="Save (Enter)" onClick={() => void send()}>
            <SendIcon width={20} height={20} />
          </button>
        )}
      </div>
      <p className="mt-4 min-h-5 text-center text-sm text-muted" role={recorder.error ? "alert" : undefined}>
        {recorder.error ||
          (agents.data && !agents.data.features.voice ? (
            <>
              Voice notes are saved. To turn them into words, connect an AI that can listen.{" "}
              <Link href="/settings#models" className="text-accent underline">
                Set it up
              </Link>
            </>
          ) : (
            "Talk, type, paste a screenshot or drop files. No need to explain."
          ))}
      </p>
      {over && (
        <div className="pointer-events-none absolute inset-2 grid place-items-center rounded-[1.75rem] border-2 border-dashed border-accent bg-solid/85 text-xl font-medium">
          Let go to add
        </div>
      )}
    </section>
  );
}
