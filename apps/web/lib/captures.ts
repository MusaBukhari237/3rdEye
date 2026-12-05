"use client";

import type { Capture, CaptureInput } from "@thirdeye/contract/live";
import { useCallback } from "react";
import useSWR, { useSWRConfig } from "swr";
import { useToast } from "@/components/Toast";
import { api, errorMessage } from "./api";
import { KEYS } from "./hooks";

/** What each state means to the owner, not to the program. */
export const CAPTURE_STATE: Record<Capture["status"], { label: string; tone: "busy" | "ok" | "ask" | "bad" | "quiet" }> = {
  new: { label: "Waiting its turn", tone: "quiet" },
  working: { label: "Figuring it out", tone: "busy" },
  done: { label: "Done", tone: "ok" },
  waiting: { label: "Has a question", tone: "ask" },
  failed: { label: "Didn't work", tone: "bad" },
  dismissed: { label: "Set aside", tone: "quiet" },
};

export const needsOwner = (capture: Capture) => capture.status === "waiting" || capture.status === "failed";

/** What needs the owner first, then the newest. */
export const sortCaptures = (list: Capture[]): Capture[] =>
  [...list].sort((a, b) => Number(needsOwner(b)) - Number(needsOwner(a)) || b.created_at.localeCompare(a.created_at));

export function useCaptures() {
  const swr = useSWR<Capture[]>(KEYS.captures);
  const { mutate } = useSWRConfig();
  const toast = useToast();

  const act = useCallback(
    async <T,>(work: () => Promise<T>, problem: string): Promise<T | null> => {
      try {
        return await work();
      } catch (error) {
        toast({ message: `${problem} ${errorMessage(error)}`, tone: "error" });
        return null;
      } finally {
        void mutate((key) => typeof key === "string" && (key.startsWith("/captures") || key === KEYS.today));
      }
    },
    [mutate, toast],
  );
  const at = (id: string) => `/captures/${encodeURIComponent(id)}`;

  return {
    ...swr,
    add: (input: CaptureInput) => act(() => api<Capture>("/captures", { method: "POST", body: input }), "Not saved."),
    process: (id: string, answer?: string) =>
      act(() => api(`${at(id)}/process`, { method: "POST", body: answer ? { answer } : {} }), "That didn't start."),
    patch: (id: string, patch: Partial<Pick<Capture, "content" | "title" | "status">>) =>
      act(() => api<Capture>(at(id), { method: "PATCH", body: patch }), "Not saved."),
    remove: (id: string) => act(() => api(at(id), { method: "DELETE" }).then(() => true), "Not deleted."),
    merge: (ids: string[]) => act(() => api<Capture>("/captures/merge", { method: "POST", body: { ids } }), "Not joined."),
    toChat: (id: string) => act(() => api<{ id: string }>(`${at(id)}/chat`, { method: "POST" }), "The chat didn't open."),
  };
}

export type Captures = ReturnType<typeof useCaptures>;
