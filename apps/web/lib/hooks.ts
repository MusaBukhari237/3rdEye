"use client";

import type { Settings, Today, Todo, TodoInput } from "@thirdeye/contract";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import { useToast } from "@/components/Toast";
import { api, errorMessage } from "./api";
import { tempId } from "./id";
import { dayKey, safeTimeZone } from "./time";
import { applyPatch, patchToday } from "./todos";

export const KEYS = {
  todos: "/todos?status=all",
  today: "/today",
  captures: "/captures",
  library: "/library",
  tree: "/library/tree",
  settings: "/settings",
  providers: "/providers",
  sessions: "/chat/sessions",
  memoryTree: "/memory/tree",
  memoryGraph: "/memory/graph",
  activity: "/activity?limit=40",
  heartbeat: "/heartbeat",
  mail: "/mail/accounts",
} as const;

export function useSettings() {
  const swr = useSWR<Settings>(KEYS.settings);
  return { ...swr, timezone: safeTimeZone(swr.data?.timezone) };
}

/** Re-renders on an interval so "overdue" and "Today" stay correct. */
export function useNow(intervalMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = setInterval(tick, intervalMs);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [intervalMs]);
  return now;
}

/** Refreshes each minute so to-dos added by agents show up while the app stays open. */
export const useTodos = () => useSWR<Todo[]>(KEYS.todos, { refreshInterval: 60_000 });

export const isPending = (todo: Todo) => todo.id.startsWith("tmp-");

/**
 * Optimistic create, update and delete: the screen changes at once and rolls back if saving fails.
 * Each resolves to what the server saved, or null when it failed.
 */
export function useTodoActions() {
  const { mutate } = useSWRConfig();
  const toast = useToast();
  const { timezone } = useSettings();

  const save = useCallback(
    async <T,>(
      request: () => Promise<T>,
      optimistic: (list: Todo[]) => Todo[],
      settle: (list: Todo[], result: T) => Todo[],
      today: (current: Today) => Today,
    ): Promise<T | null> => {
      void mutate<Today>(KEYS.today, (current) => current && today(current), { revalidate: false });
      try {
        const saved = request();
        await mutate<Todo[], T>(KEYS.todos, saved, {
          optimisticData: (current) => optimistic(current ?? []),
          populateCache: (result, current) => settle(current ?? [], result),
          rollbackOnError: true,
          revalidate: true,
        });
        return await saved;
      } catch (error) {
        toast({ message: `Not saved. ${errorMessage(error)}`, tone: "error" });
        return null;
      } finally {
        void mutate(KEYS.today);
      }
    },
    [mutate, toast],
  );

  const add = useCallback(
    (input: TodoInput) => {
      const now = new Date().toISOString();
      const temp: Todo = {
        id: tempId(),
        gist: "",
        description: "",
        project: "",
        status: "open",
        stage: "todo",
        cover: "",
        thumb: null,
        origin: null,
        steps: [],
        repeat: null,
        series_id: null,
        priority: 0,
        due_at: null,
        remind_at: null,
        reminded_at: null,
        source: "me",
        created_at: now,
        updated_at: now,
        done_at: null,
        ...input,
      };
      const dueToday =
        !!temp.due_at && dayKey(new Date(temp.due_at), timezone) === dayKey(new Date(), timezone);
      return save(
        () => api<Todo>("/todos", { method: "POST", body: input }),
        (list) => [temp, ...list],
        (list, saved) => [saved, ...list.filter((t) => t.id !== saved.id)],
        (today) => (dueToday ? { ...today, today: [...today.today, temp] } : today),
      );
    },
    [save, timezone],
  );

  const update = useCallback(
    (id: string, patch: Partial<Todo>) =>
      save(
        () => api<Todo>(`/todos/${encodeURIComponent(id)}`, { method: "PATCH", body: patch }),
        (list) => list.map((t) => (t.id === id ? applyPatch(t, patch) : t)),
        (list, saved) => list.map((t) => (t.id === id ? saved : t)),
        (today) => patchToday(today, id, patch),
      ),
    [save],
  );

  const remove = useCallback(
    (id: string) =>
      save(
        () => api(`/todos/${encodeURIComponent(id)}`, { method: "DELETE" }),
        (list) => list.filter((t) => t.id !== id),
        (list) => list.filter((t) => t.id !== id),
        (today) => patchToday(today, id, null),
      ),
    [save],
  );

  /** The checkbox: done with an undo toast, or reopen. */
  const toggle = useCallback(
    (todo: Todo) => {
      if (todo.status === "done") return update(todo.id, { status: "open" });
      toast({
        message: `Done: ${todo.title}`,
        actionLabel: "Undo",
        onAction: () => void update(todo.id, { status: "open" }),
      });
      return update(todo.id, { status: "done" });
    },
    [toast, update],
  );

  return { add, update, remove, toggle };
}

/**
 * An item opened from the URL (?id=…). Opening pushes a history entry,
 * so the phone's back button closes it.
 */
export function useUrlSelection(name: string) {
  const params = useSearchParams();
  const pathname = usePathname();
  const selected = params.get(name);
  const pushed = useRef(false);

  useEffect(() => {
    if (!selected) pushed.current = false;
  }, [selected]);

  const open = useCallback(
    (value: string) => {
      const url = `${pathname}?${name}=${encodeURIComponent(value)}`;
      if (new URLSearchParams(window.location.search).has(name)) {
        window.history.replaceState(null, "", url);
      } else {
        pushed.current = true;
        window.history.pushState(null, "", url);
      }
    },
    [name, pathname],
  );

  const close = useCallback(() => {
    if (pushed.current) {
      pushed.current = false;
      window.history.back();
    } else {
      window.history.replaceState(null, "", pathname);
    }
  }, [pathname]);

  return { selected, open, close };
}
