"use client";

import type { AccessMode, ChatEvent, ChatGroup, ChatMessage, ChatSend, ChatSession } from "@thirdeye/contract/chat";
import { useCallback, useEffect, useRef, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { api, errorMessage } from "@/lib/api";
import { type ChatDetail, chatPath, messageInput, updateChat } from "@/lib/chat";
import { tempId } from "@/lib/id";
import { useLive } from "@/lib/live";

export const CHAT_LIST = "/chat";
export const ARCHIVED = "/chat?archived=true";

export interface ChatList {
  sessions: ChatSession[];
  groups: ChatGroup[];
}

const listKeys = [CHAT_LIST, ARCHIVED, "/chat?origin=page"];
const isArchivedKey = (key: string) => key === ARCHIVED;

function withSession(data: ChatList | undefined, session: ChatSession, key: string): ChatList | undefined {
  if (!data) return data;
  const sessions = data.sessions.filter((item) => item.id !== session.id);
  const include = isArchivedKey(key) === session.archived && (key !== "/chat?origin=page" || session.origin === "page");
  return { ...data, sessions: include ? [...sessions, session].sort((a, b) => b.updated.localeCompare(a.updated)) : sessions };
}

export function useChatList() {
  const active = useSWR<ChatList>(CHAT_LIST);
  const archived = useSWR<ChatList>(ARCHIVED);
  const { mutate } = useSWRConfig();
  useLive("chat", ({ event }) => {
    if (event.type === "session") {
      for (const key of listKeys) void mutate<ChatList>(key, (data) => withSession(data, event.session, key), false);
    } else if (event.type === "gone") {
      for (const key of listKeys) void mutate<ChatList>(key, (data) => data && {
        ...data, sessions: data.sessions.filter((session) => session.id !== event.session_id),
      }, false);
    }
  });
  return { active, archived, reload: () => Promise.all([active.mutate(), archived.mutate()]) };
}

export function useChatSession(id: string | null) {
  const detail = useSWR<ChatDetail>(id ? chatPath(id) : null);
  const { mutate } = useSWRConfig();
  const change = useCallback((session: ChatSession) => {
    for (const key of listKeys) void mutate<ChatList>(key, (data) => withSession(data, session, key), false);
    void mutate<ChatDetail>(chatPath(session.id), (data) => data && { ...data, session }, false);
  }, [mutate]);
  const seed = useCallback((session: ChatSession) => {
    change(session);
    void mutate<ChatDetail>(chatPath(session.id), { session, messages: [] }, false);
  }, [change, mutate]);
  const batch = useRef<{ id: string; events: ChatEvent[]; frame: number } | null>(null);

  useLive("chat", ({ event }) => {
    const eventId = event.type === "session" ? event.session.id : event.session_id;
    if (!id || id !== eventId) return;
    const current = batch.current;
    if (current?.id === id) {
      current.events.push(event);
      return;
    }
    const events = [event];
    const frame = requestAnimationFrame(() => {
      batch.current = null;
      const key = chatPath(id);
      // Leave an initial request in flight. Its snapshot includes the work already stored.
      if (!detail.data) {
        if (events.some((item) => item.type === "done" || item.type === "message")) void mutate(key);
        return;
      }
      void mutate<ChatDetail>(key, (data) => data && events.reduce(updateChat, data), false);
    });
    if (current) cancelAnimationFrame(current.frame);
    batch.current = { id, events, frame };
  });

  useEffect(() => () => {
    const current = batch.current;
    if (current?.id !== id) return;
    cancelAnimationFrame(current.frame);
    batch.current = null;
    if (id) void mutate<ChatDetail>(chatPath(id), (data) => data && current.events.reduce(updateChat, data), false);
  }, [id, mutate]);

  const patch = useCallback(async (id: string, values: Partial<ChatSession>) => {
    const saved = await api<ChatSession>(chatPath(id), { method: "PATCH", body: values });
    change(saved);
    return saved;
  }, [change]);

  return { ...detail, seed, patch };
}

export interface ChatOptions {
  model: string;
  effort: string;
  access: AccessMode;
}

export const DEFAULT_CHAT_OPTIONS: ChatOptions = { model: "", effort: "", access: "ask" };
export type PendingTurn = { key: string; input: ChatSend; sending: boolean; error?: string };

export function matchPending(messages: ChatMessage[], pending: PendingTurn[], known: Set<string>) {
  const fresh = messages.filter((message) => message.role === "user" && !known.has(message.id));
  if (!fresh.length) return pending;
  const matched = new Set<string>();
  for (const message of fresh) {
    const received = messageInput(message);
    const match = pending.find(({ input, key, error }) =>
      !error && !matched.has(key) && received.text === input.text && received.files?.join() === (input.files ?? []).join(),
    );
    if (match) matched.add(match.key);
    known.add(message.id);
  }
  return matched.size ? pending.filter((turn) => !matched.has(turn.key)) : pending;
}

/** The API owns the queue. This covers the time between pressing send and the server showing that turn. */
export function usePendingTurns(id: string | null, messages: ChatMessage[] | undefined) {
  const [pendingByChat, setPending] = useState<Record<string, PendingTurn[]>>({});
  const known = useRef(new Map<string, Set<string>>());
  const last = useRef(new Map<string, ChatMessage[]>());

  useEffect(() => {
    if (!id || !messages || last.current.get(id) === messages) return;
    last.current.set(id, messages);
    const seen = known.current.get(id);
    if (!seen) {
      known.current.set(id, new Set(messages.map((message) => message.id)));
      return;
    }
    const before = new Set(seen);
    for (const message of messages) seen.add(message.id);
    setPending((all) => {
      const pending = all[id];
      if (!pending?.length) return all;
      // A copy: React may run this twice, and matching marks what it has seen.
      const next = matchPending(messages, pending, new Set(before));
      return next === pending ? all : { ...all, [id]: next };
    });
  }, [id, messages]);

  const send = useCallback(async (sessionId: string, input: ChatSend, retryKey?: string) => {
    const key = retryKey ?? tempId();
    if (!known.current.has(sessionId)) known.current.set(sessionId, new Set());
    const turn: PendingTurn = { key, input, sending: true };
    setPending((all) => ({ ...all, [sessionId]: [...(all[sessionId] ?? []).filter((item) => item.key !== key), turn] }));
    function update(patch: Partial<PendingTurn>) {
      setPending((all) => ({
        ...all, [sessionId]: (all[sessionId] ?? []).map((item) => item.key === key ? { ...item, ...patch } : item),
      }));
    }
    try {
      await api(chatPath(sessionId) + "/messages", { method: "POST", body: input });
      update({ sending: false });
    } catch (error) {
      update({ sending: false, error: errorMessage(error) });
    }
  }, []);

  const dismiss = (key: string) => {
    if (!id) return;
    setPending((all) => ({ ...all, [id]: (all[id] ?? []).filter((item) => item.key !== key) }));
  };
  const clearQueued = (sessionId: string) => {
    setPending((all) => ({ ...all, [sessionId]: (all[sessionId] ?? []).filter((item) => item.error || item.sending) }));
  };

  return { pending: id ? pendingByChat[id] ?? [] : [], send, dismiss, clearQueued };
}
