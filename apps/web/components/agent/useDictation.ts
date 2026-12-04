"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface Recognition extends EventTarget {
  lang: string;
  continuous: boolean;
  start(): void;
  stop(): void;
  onresult:
    | ((event: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void)
    | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

const engine = () => {
  const w = window as unknown as Record<string, (new () => Recognition) | undefined>;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};

/** Speech to text by the browser itself, where it has it (Edge, Chrome, Safari). */
export function useDictation(onText: (text: string) => void) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const current = useRef<Recognition | null>(null);
  const latest = useRef(onText);
  latest.current = onText;

  useEffect(() => {
    // Browsers give out the microphone on https and localhost only.
    setSupported(window.isSecureContext && !!engine());
    return () => current.current?.stop();
  }, []);

  const stop = useCallback(() => current.current?.stop(), []);

  const toggle = useCallback(() => {
    if (current.current) return current.current.stop();
    const Engine = engine();
    if (!Engine) return;
    const recognition = new Engine();
    recognition.lang = navigator.language || "en-US";
    recognition.continuous = true;
    recognition.onresult = (event) => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i]!;
        if (result.isFinal) latest.current(result[0]!.transcript.trim());
      }
    };
    const end = () => {
      current.current = null;
      setListening(false);
    };
    recognition.onend = end;
    recognition.onerror = end;
    current.current = recognition;
    setListening(true);
    recognition.start();
  }, []);

  return { supported, listening, toggle, stop };
}
