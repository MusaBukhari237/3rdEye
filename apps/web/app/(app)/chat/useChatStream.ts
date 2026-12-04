"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { emptyStream, parseChatEvent, reduceStream, type StreamState } from "@/lib/chat";

const STALL_MS = 120_000;
const AFTER_RECONNECT_MS = 30_000;

/**
 * One event stream for all chats. `onSettled` runs when a reply ends (or goes silent),
 * `onReconnect` after a dropped connection, because events may have been missed.
 */
export function useChatStream(handlers: { onSettled: (sessionId: string) => void; onReconnect: () => void }) {
  const [streams, setStreams] = useState<Record<string, StreamState>>({});
  const [connected, setConnected] = useState(true);
  const latest = useRef(handlers);
  latest.current = handlers;
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const cancel = useCallback((sessionId: string) => {
    clearTimeout(timers.current.get(sessionId));
    timers.current.delete(sessionId);
    setStreams(({ [sessionId]: _removed, ...rest }) => rest);
  }, []);

  /** If nothing arrives for a while, show what the server has instead of waiting forever. */
  const watch = useCallback(
    (sessionId: string, delay: number) => {
      clearTimeout(timers.current.get(sessionId));
      timers.current.set(
        sessionId,
        setTimeout(() => {
          cancel(sessionId);
          latest.current.onSettled(sessionId);
        }, delay),
      );
    },
    [cancel],
  );

  const begin = useCallback(
    (sessionId: string) => {
      setStreams((all) => ({ ...all, [sessionId]: emptyStream() }));
      watch(sessionId, STALL_MS);
    },
    [watch],
  );

  /** Drops a finished reply once the saved message is loaded. Errors stay visible. */
  const settle = useCallback((sessionId: string) => {
    setStreams((all) => {
      const stream = all[sessionId];
      if (!stream?.done || stream.error) return all;
      const { [sessionId]: _removed, ...rest } = all;
      return rest;
    });
  }, []);

  useEffect(() => {
    let source: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let dropped = false;
    const pendingTimers = timers.current;

    const receive = (raw: Event) => {
      const event = parseChatEvent(String((raw as MessageEvent).data), raw.type);
      if (!event) return;
      const id = event.session_id;
      setStreams((all) => ({ ...all, [id]: reduceStream(all[id], event) }));
      if (event.type === "done" || event.type === "error") {
        clearTimeout(pendingTimers.get(id));
        pendingTimers.delete(id);
        latest.current.onSettled(id);
      } else {
        watch(id, STALL_MS);
      }
    };

    const connect = () => {
      source = new EventSource("/api/proxy/chat/events");
      for (const name of ["message", "delta", "done", "tool", "change"]) source.addEventListener(name, receive);
      source.onopen = () => {
        failures = 0;
        setConnected(true);
        if (!dropped) return;
        dropped = false;
        for (const id of pendingTimers.keys()) watch(id, AFTER_RECONNECT_MS);
        latest.current.onReconnect();
      };
      source.onerror = (event) => {
        // An SSE event named "error" carries data; a broken connection does not.
        if ("data" in event) return receive(event);
        dropped = true;
        // The browser retries by itself unless the stream was closed for good.
        if (source?.readyState !== EventSource.CLOSED) return;
        setConnected(false);
        // Sends us to the login page if the session ran out.
        api("/health").catch(() => {});
        retry = setTimeout(connect, Math.min(1000 * 2 ** failures++, 15_000));
      };
    };

    connect();
    return () => {
      clearTimeout(retry);
      source?.close();
      for (const timer of pendingTimers.values()) clearTimeout(timer);
      pendingTimers.clear();
    };
  }, [watch]);

  return { streams, connected, begin, cancel, settle };
}
