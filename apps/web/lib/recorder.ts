"use client";

// Records the microphone. The sound stays in memory until it is uploaded, so a failed upload can be tried again.
import { useCallback, useEffect, useRef, useState } from "react";

const TYPES = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"];
/** How many bars `levels` keeps. */
export const LEVELS = 48;

export interface Recording {
  blob: Blob;
  seconds: number;
}

export function useRecorder() {
  const [state, setState] = useState<"off" | "starting" | "on" | "paused">("off");
  const [seconds, setSeconds] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const [error, setError] = useState("");
  const media = useRef<MediaRecorder | null>(null);
  const cleanup = useRef<(() => void) | null>(null);
  const chunks = useRef<Blob[]>([]);
  const clock = useRef({ total: 0, since: 0 });
  const elapsed = () => clock.current.total + (clock.current.since ? (performance.now() - clock.current.since) / 1000 : 0);

  const release = useCallback(() => {
    cleanup.current?.();
    cleanup.current = null;
    media.current = null;
    setState("off");
    setLevels([]);
  }, []);
  useEffect(() => () => cleanup.current?.(), []);

  const start = useCallback(async () => {
    if (media.current) return;
    setError("");
    // Browsers give out the microphone on https and on this computer only.
    if (!window.isSecureContext || !navigator.mediaDevices) {
      setError("Recording needs a secure address (https).");
      return;
    }
    setState("starting");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (cause) {
      const name = (cause as DOMException).name;
      setError(name === "NotFoundError" ? "No microphone found." : name === "NotAllowedError" ? "Allow the microphone for this page, then try again." : "The microphone didn't start.");
      setState("off");
      return;
    }
    const type = TYPES.find((candidate) => MediaRecorder.isTypeSupported(candidate));
    const recorder = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 48_000 });
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    const timer = setInterval(() => {
      setSeconds(elapsed());
      if (recorder.state !== "recording") return;
      analyser.getByteTimeDomainData(samples);
      const loud = Math.sqrt(samples.reduce((sum, v) => sum + ((v - 128) / 128) ** 2, 0) / samples.length);
      setLevels((list) => [...list.slice(-(LEVELS - 1)), Math.min(1, loud * 4.5)]);
    }, 80);
    cleanup.current = () => {
      clearInterval(timer);
      for (const track of stream.getTracks()) track.stop();
      void context.close();
    };
    media.current = recorder;
    chunks.current = [];
    recorder.ondataavailable = (event) => event.data.size && chunks.current.push(event.data);
    clock.current = { total: 0, since: performance.now() };
    setSeconds(0);
    setLevels([]);
    recorder.start(1_000);
    setState("on");
  }, []);

  const pause = useCallback(() => {
    const recorder = media.current;
    if (!recorder) return;
    if (recorder.state === "recording") {
      clock.current = { total: elapsed(), since: 0 };
      recorder.pause();
      setState("paused");
    } else {
      clock.current.since = performance.now();
      recorder.resume();
      setState("on");
    }
  }, []);

  /** Ends the recording and gives it back. null when there was nothing. */
  const stop = useCallback(
    () =>
      new Promise<Recording | null>((resolve) => {
        const recorder = media.current;
        if (!recorder) return resolve(null);
        const length = elapsed();
        recorder.addEventListener("stop", () => {
          const blob = new Blob(chunks.current, { type: recorder.mimeType });
          release();
          resolve(blob.size ? { blob, seconds: length } : null);
        });
        recorder.stop();
      }),
    [release],
  );

  const cancel = useCallback(() => {
    if (media.current?.state !== "inactive") media.current?.stop();
    release();
  }, [release]);

  return { state, seconds, levels, error, start, pause, stop, cancel };
}

export const formatSeconds = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
export const recordingName = (blob: Blob) => `voice.${blob.type.includes("mp4") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm"}`;
