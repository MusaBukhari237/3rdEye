"use client";

import type { Job } from "@thirdeye/contract/agents";
import type { InstalledTool, StoreTool, ToolManifest } from "@thirdeye/contract/tools";
import { useCallback, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { useToast } from "@/components/Toast";
import { api, errorMessage } from "./api";

export { CATEGORY_WORDS as CATEGORIES, PERMISSION_WORDS as PERMISSION } from "@thirdeye/contract/tools";

export type ToolSource = { source: "builtin" | "store" | "made"; id: string } | { source: "repo"; repo: string; ref?: string } | { source: "folder"; path: string };

export interface Inspection {
  manifest: ToolManifest;
  warnings: string[];
  size: number;
  fingerprint: string;
}

export const sourceOf = (tool: StoreTool): ToolSource => ({ source: tool.repo === "builtin" ? "builtin" : "store", id: tool.id });

export function useTools() {
  const { data, error, mutate } = useSWR<InstalledTool[]>("/tools", { shouldRetryOnError: false });
  return { tools: data ?? [], ready: data !== undefined, error, mutate };
}

/** Reads a tool first without running anything, then adds exactly what was read. Resolves when it is in. */
export async function addTool(source: ToolSource, inspection?: Inspection): Promise<Job> {
  const read = inspection ?? (await api<Inspection>("/tools/inspect", { method: "POST", body: source }));
  return api<Job>("/tools", { method: "POST", body: { ...source, fingerprint: read.fingerprint } });
}

export function useToolActions() {
  const { mutate } = useSWRConfig();
  const toast = useToast();
  const [busy, setBusy] = useState("");

  const refresh = useCallback(() => mutate((key) => typeof key === "string" && /^\/(tools|store)/.test(key)), [mutate]);
  const act = useCallback(
    async <T,>(key: string, problem: string, work: () => Promise<T>): Promise<T | null> => {
      setBusy(key);
      try {
        return await work();
      } catch (error) {
        toast({ message: `${problem} ${errorMessage(error)}`, tone: "error" });
        return null;
      } finally {
        setBusy("");
        void refresh();
      }
    },
    [refresh, toast],
  );

  return {
    busy,
    act,
    refresh,
    add: (key: string, source: ToolSource, inspection?: Inspection) =>
      act(key, "It wasn't added.", async () => finished(await addTool(source, inspection))),
    enable: (tool: InstalledTool, enabled: boolean) =>
      act(tool.id, "Nothing changed.", () => api(`/tools/${tool.id}`, { method: "PATCH", body: { enabled } })),
    update: (tool: InstalledTool) => act(tool.id, "It wasn't updated.", async () => finished(await api<Job>(`/tools/${tool.id}/update`, { method: "POST" }))),
    remove: (tool: InstalledTool, data: "keep" | "delete") => act(tool.id, "It wasn't removed.", () => api(`/tools/${tool.id}?data=${data}`, { method: "DELETE" }).then(() => true)),
  };
}

/** Waits for a job, and turns a failed one into an error in plain words. */
async function finished(job: Job): Promise<Job> {
  let now = job;
  while (now.status === "running" || now.status === "waiting") {
    await new Promise((resolve) => setTimeout(resolve, 400));
    now = await api<Job>(`/tools/jobs/${encodeURIComponent(job.id)}`);
  }
  if (now.status !== "done") throw new Error(now.error || "It stopped early.");
  return now;
}

export const formatSize = (bytes: number) => (bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`);
