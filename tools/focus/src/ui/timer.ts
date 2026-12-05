import { useEffect, useState } from "preact/hooks";
import type { Run } from "../types.ts";

const leftOf = (run: Run) => run.minutes * 60_000 - ((run.paused_at ? Date.parse(run.paused_at) : Date.now()) - Date.parse(run.started) - run.paused_ms);

/** Milliseconds left, counted from the start time so it is right after the computer slept. */
export function useLeft(run: Run) {
  const [left, setLeft] = useState(leftOf(run));
  useEffect(() => {
    setLeft(leftOf(run));
    if (run.paused_at) return;
    const timer = setInterval(() => setLeft(leftOf(run)), 250);
    return () => clearInterval(timer);
  }, [run]);
  return left;
}
export function clockText(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
