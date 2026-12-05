"use client";

// One live connection for the whole app (GET /events). "changed" events refresh what is on screen;
// pages that need more use useLive.
import type { LiveEvent } from "@thirdeye/contract/live";
import { useEffect, useRef } from "react";
import { useSWRConfig } from "swr";

type Changed = Extract<LiveEvent, { type: "changed" }>["what"];

/** Every SWR key that starts with one of these is loaded again. */
const REFRESH: Record<Changed, string[]> = {
  todos: ["/todos", "/today"],
  memory: ["/memory"],
  captures: ["/captures", "/today"],
  activity: ["/activity"],
  heartbeat: ["/heartbeat"],
  tools: ["/tools", "/store"],
  agents: ["/agents"],
  settings: ["/settings"],
  import: ["/import"],
  remote: ["/remote"],
  apps: ["/apps"],
};

type Listener = (event: LiveEvent) => void;
const listeners = new Set<Listener>();
let source: EventSource | null = null;
let closing: ReturnType<typeof setTimeout> | undefined;
let lost = false;

function open() {
  clearTimeout(closing);
  if (source) return;
  source = new EventSource("/api/proxy/events");
  source.onmessage = (message) => {
    const event = JSON.parse(message.data as string) as LiveEvent;
    for (const listener of [...listeners]) listener(event);
  };
  source.onerror = () => {
    lost = true;
    // The browser retries by itself unless the server answered with an error.
    if (source?.readyState === EventSource.CLOSED) {
      source = null;
      closing = setTimeout(() => listeners.size && open(), 5_000);
    }
  };
  source.onopen = () => {
    if (!lost) return;
    lost = false;
    // Things may have changed while we were away.
    for (const what of Object.keys(REFRESH) as Changed[]) for (const listener of [...listeners]) listener({ type: "changed", what });
  };
}

function subscribe(listener: Listener) {
  listeners.add(listener);
  open();
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    // Page changes unmount and mount listeners; keep the connection across them.
    closing = setTimeout(() => {
      if (listeners.size) return;
      source?.close();
      source = null;
    }, 1_000);
  };
}

export function useLive<T extends LiveEvent["type"]>(type: T, handler: (event: Extract<LiveEvent, { type: T }>) => void) {
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });
  useEffect(
    () => subscribe((event) => event.type === type && latest.current(event as Extract<LiveEvent, { type: T }>)),
    [type],
  );
}

/** Mounted once, in the shell. */
export function LiveRefresh() {
  const { mutate } = useSWRConfig();
  const waiting = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useLive("changed", ({ what }) => {
    // A busy agent makes many changes at once; one reload covers them.
    clearTimeout(waiting.current.get(what));
    waiting.current.set(
      what,
      setTimeout(() => void mutate((key) => typeof key === "string" && REFRESH[what].some((prefix) => key.startsWith(prefix))), 120),
    );
  });
  return null;
}
