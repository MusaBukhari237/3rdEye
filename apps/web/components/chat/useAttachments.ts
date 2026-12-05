"use client";

import type { FileRef } from "@thirdeye/contract/chat";
import { useEffect, useRef, useState } from "react";
import { api, errorMessage } from "@/lib/api";
import { tempId } from "@/lib/id";
import { uploadFile } from "@/lib/upload";

const MAX_UPLOAD = 200 * 1024 * 1024;
const PREVIEW = /^image\/(?:png|jpeg|gif|webp|avif)$/i;

interface Attachment {
  key: string;
  file: File;
  preview: string;
  progress: number | null;
  saved?: FileRef;
  error?: string;
}

export function useAttachments() {
  const [items, setItems] = useState<Attachment[]>([]);
  const uploads = useRef(new Map<string, AbortController>());
  const previews = useRef(new Map<string, string>());

  useEffect(() => {
    const requests = uploads.current;
    const urls = previews.current;
    return () => {
      for (const request of requests.values()) request.abort();
      for (const url of urls.values()) URL.revokeObjectURL(url);
      requests.clear();
      urls.clear();
    };
  }, []);

  function upload(item: Attachment) {
    if (item.file.size > MAX_UPLOAD || uploads.current.has(item.key)) return;
    const patch = (values: Partial<Attachment>) => setItems((list) => list.map((row) => row.key === item.key ? { ...row, ...values } : row));
    patch({ error: undefined, progress: 0 });
    const request = new AbortController();
    uploads.current.set(item.key, request);
    void uploadFile(item.file, {
      signal: request.signal,
      onProgress: (share) => patch({ progress: Math.min(99, Math.round(share * 100)) }),
    }).then((saved) => patch({ saved, progress: null }), (error: unknown) => {
      if (!request.signal.aborted) patch({ error: errorMessage(error), progress: null });
    }).finally(() => {
      if (uploads.current.get(item.key) === request) uploads.current.delete(item.key);
    });
  }

  function attach(files: File[]) {
    const added = files.map((file) => {
      const key = tempId();
      const preview = PREVIEW.test(file.type) ? URL.createObjectURL(file) : "";
      if (preview) previews.current.set(key, preview);
      return {
        key, file, preview, progress: file.size > MAX_UPLOAD ? null : 0,
        error: file.size > MAX_UPLOAD ? "Choose a file under 200 MB." : undefined,
      };
    });
    setItems((list) => [...list, ...added]);
    for (const item of added) upload(item);
    return added;
  }

  function remove(keys: string[]) {
    for (const key of keys) {
      uploads.current.get(key)?.abort();
      uploads.current.delete(key);
      const url = previews.current.get(key);
      if (url) URL.revokeObjectURL(url);
      previews.current.delete(key);
    }
    setItems((list) => list.filter((row) => !keys.includes(row.key)));
  }

  return { items, attach, upload, remove };
}

export function useVoice(enabled: boolean, onText: (text: string) => void) {
  const [status, setStatus] = useState<"idle" | "starting" | "recording" | "transcribing">("idle");
  const [problem, setProblem] = useState("");
  const live = useRef(false);
  const media = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const request = useRef<AbortController | null>(null);
  const receive = useRef(onText);
  receive.current = onText;

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      if (media.current?.state === "recording") media.current.stop();
      stream.current?.getTracks().forEach((track) => track.stop());
      request.current?.abort();
    };
  }, []);

  async function transcribe(blob: Blob) {
    if (!live.current) return;
    setStatus("transcribing");
    const controller = new AbortController();
    request.current = controller;
    const extension = blob.type.includes("mp4") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm";
    try {
      const file = await uploadFile(blob, { name: "Voice note." + extension, signal: controller.signal });
      const result = await api<{ text: string }>("/agents/transcribe", { method: "POST", body: { file_id: file.id }, signal: controller.signal });
      if (!result.text.trim()) throw new Error("No words were heard.");
      receive.current(result.text.trim());
    } catch (error) {
      if (!controller.signal.aborted) setProblem("Couldn’t write out the recording. " + errorMessage(error));
    } finally {
      if (live.current) setStatus("idle");
      request.current = null;
    }
  }

  async function toggle() {
    if (media.current?.state === "recording") {
      media.current.stop();
      return;
    }
    if (!enabled || status !== "idle") return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setProblem("Recording needs a secure connection and a browser that can use the microphone.");
      return;
    }
    setStatus("starting");
    setProblem("");
    try {
      const source = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!live.current) {
        source.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = source;
      const recorder = new MediaRecorder(source);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = () => {
        source.getTracks().forEach((track) => track.stop());
        stream.current = null;
        media.current = null;
        void transcribe(new Blob(chunks, { type: recorder.mimeType }));
      };
      recorder.onerror = () => {
        source.getTracks().forEach((track) => track.stop());
        stream.current = null;
        media.current = null;
        if (live.current) {
          setStatus("idle");
          setProblem("Recording stopped. Check your microphone and try again.");
        }
      };
      media.current = recorder;
      recorder.start();
      setStatus("recording");
    } catch {
      stream.current?.getTracks().forEach((track) => track.stop());
      stream.current = null;
      media.current = null;
      if (live.current) {
        setStatus("idle");
        setProblem("Couldn’t use the microphone. Check your browser permissions and try again.");
      }
    }
  }

  return { status, problem, toggle };
}
