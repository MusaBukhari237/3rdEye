"use client";

import type { AgentsState } from "@thirdeye/contract/agents";
import type { Capture } from "@thirdeye/contract/live";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { api, errorMessage } from "@/lib/api";
import { formatSeconds, LEVELS, recordingName, type Recording, useRecorder } from "@/lib/recorder";
import { uploadFile } from "@/lib/upload";
import { CloseIcon, PauseIcon, PlayIcon, StopIcon } from "../icons";
import { useToast } from "../Toast";
import { Spinner } from "../ui";

export function Levels({ levels, className = "" }: { levels: number[]; className?: string }) {
  return (
    <span aria-hidden="true" className={`levels ${className}`}>
      {Array.from({ length: LEVELS }, (_, i) => (
        <span key={i} style={{ height: `${Math.max(6, (levels[levels.length - LEVELS + i] ?? 0) * 100)}%` }} />
      ))}
    </span>
  );
}

/** Recording from anywhere in the app. Starts at once; what you say becomes a capture. */
export function VoiceBar({ onClose }: { onClose: () => void }) {
  const recorder = useRecorder();
  const { start, cancel } = recorder;
  const { mutate } = useSWRConfig();
  const toast = useToast();
  const agents = useSWR<AgentsState>("/agents");
  const [saving, setSaving] = useState(false);
  const [kept, setKept] = useState<Recording | null>(null);
  const stop = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    void start();
    return cancel;
  }, [start, cancel]);
  useEffect(() => {
    if (recorder.state === "on") stop.current?.focus();
  }, [recorder.state]);

  async function save(recording: Recording | null) {
    if (!recording) return onClose();
    setSaving(true);
    setKept(recording);
    try {
      const file = await uploadFile(recording.blob, { name: recordingName(recording.blob) });
      const capture = await api<Capture>("/captures", { method: "POST", body: { files: [file.id], from: "app" } });
      void mutate((key) => typeof key === "string" && key.startsWith("/captures"));
      toast({ message: "Saved. 3rdEye is listening to it now." });
      void capture;
      onClose();
    } catch (error) {
      toast({ message: `Not saved yet. ${errorMessage(error)}`, tone: "error" });
      setSaving(false);
    }
  }

  const voiceOff = agents.data && !agents.data.features.voice;
  return (
    <div role="dialog" aria-label="Recording" className="float fixed top-20 right-3 z-40 flex animate-[pop_0.2s_var(--ease)] items-center gap-2 rounded-full p-2 max-sm:left-3 md:top-24 md:right-5">
      {recorder.error ? (
        <p role="alert" className="px-4 text-sm">{recorder.error}</p>
      ) : kept ? (
        <p className="px-4 text-sm">{saving ? "Saving…" : "Your recording is still here."}</p>
      ) : (
        <>
          <span className={`ml-2 size-2.5 rounded-full bg-[#ff3355] ${recorder.state === "on" ? "animate-pulse" : "opacity-40"}`} />
          <span className="num w-12 text-sm">{formatSeconds(recorder.seconds)}</span>
          <Levels levels={recorder.levels} className="h-8 w-40 text-accent max-sm:flex-1" />
          <button type="button" className="icon-btn" aria-label={recorder.state === "paused" ? "Go on" : "Pause"} onClick={recorder.pause}>
            {recorder.state === "paused" ? <PlayIcon width={18} height={18} /> : <PauseIcon width={18} height={18} />}
          </button>
        </>
      )}
      {!recorder.error && (
        <button
          ref={stop}
          type="button"
          className="btn btn-primary px-4"
          disabled={saving || (!kept && recorder.state !== "on" && recorder.state !== "paused")}
          onClick={async () => void save(kept ?? (await recorder.stop()))}
        >
          {saving ? <Spinner /> : <StopIcon width={15} height={15} />} {kept && !saving ? "Try again" : "Done"}
        </button>
      )}
      <button type="button" className="icon-btn" aria-label="Throw away" onClick={onClose} disabled={saving}>
        <CloseIcon width={18} height={18} />
      </button>
      {voiceOff && !recorder.error && (
        <p className="menu absolute top-full right-0 mt-2 w-72 p-3 text-sm text-muted">
          It will be saved. To turn it into words, connect an AI that can listen. <Link href="/settings#models" className="text-accent underline">Set it up</Link>
        </p>
      )}
    </div>
  );
}
