"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { useSettings } from "@/lib/hooks";

export interface Command {
  id: string;
  title: string;
  keys: string;
  run: () => void;
  global?: boolean;
}

const active = new Map<string, Command[]>();
const known = new Map<string, Command>();
const listeners = new Set<() => void>();
const empty: Command[] = [];
let snapshot = empty;
let overrides: Record<string, string> = {};

export function shortcutOf(event: Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">): string {
  const key = event.key;
  if (["Alt", "Control", "Meta", "Shift", "AltGraph", "Dead", "Unidentified"].includes(key)) return "";
  return [event.ctrlKey && "Ctrl", event.altKey && "Alt", event.shiftKey && "Shift", event.metaKey && "Meta", key === " " ? "Space" : key.length === 1 ? key.toUpperCase() : key].filter(Boolean).join("+");
}

function dispatch(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.repeat || document.querySelector("dialog[open]")) return;
  const editable = (event.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable=false])");
  if (editable && !event.altKey && !event.metaKey && !(event.ctrlKey && event.shiftKey)) return;
  const pressed = shortcutOf(event);
  if (!pressed) return;
  const match = [...active.values()].map((items) => items.at(-1)!).filter((item) => (overrides[item.id] ?? item.keys) === pressed);
  if (match.length === 1) {
    event.preventDefault();
    match[0]!.run();
  }
}

export function useCommand({ id, title, keys, run, global }: Command) {
  const latest = useRef(run);
  latest.current = run;
  const { data } = useSettings();
  useEffect(() => {
    overrides = data?.shortcuts ?? {};
  }, [data?.shortcuts]);
  useEffect(() => {
    const command = { id, title, keys, global, run: () => latest.current() };
    known.set(id, { ...command, run: () => active.get(id)?.at(-1)?.run() });
    snapshot = [...known.values()];
    for (const listener of listeners) listener();
    if (active.size === 0) window.addEventListener("keydown", dispatch);
    active.set(id, [...(active.get(id) ?? []), command]);
    return () => {
      const remaining = active.get(id)?.filter((item) => item !== command) ?? [];
      if (remaining.length) active.set(id, remaining);
      else active.delete(id);
      if (active.size === 0) window.removeEventListener("keydown", dispatch);
    };
  }, [id, title, keys, global]);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const useCommands = () => useSyncExternalStore(subscribe, () => snapshot, () => empty);

