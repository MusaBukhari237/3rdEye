"use client";

import type { HeartbeatPart, HeartbeatRun, HeartbeatState } from "@thirdeye/contract/live";
import { useCallback, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { useToast } from "@/components/Toast";
import { api, errorMessage } from "./api";
import { KEYS } from "./hooks";

/** State of the heartbeat everywhere it is shown, with start and stop. Live events keep it fresh. */
export function useHeartbeat() {
  const swr = useSWR<HeartbeatState>(KEYS.heartbeat);
  const { mutate } = useSWRConfig();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const last = swr.data?.runs[0];
  const running = last?.status === "running" ? last : undefined;

  const act = useCallback(
    async (path: string, body: unknown, problem: string) => {
      setBusy(true);
      try {
        await api(path, { method: "POST", body });
        await mutate((key) => typeof key === "string" && key.startsWith("/heartbeat"));
        return true;
      } catch (error) {
        toast({ message: `${problem} ${errorMessage(error)}`, tone: "error" });
        return false;
      } finally {
        setBusy(false);
      }
    },
    [mutate, toast],
  );

  return {
    ...swr,
    running,
    /** The newest run that has ended. */
    last: swr.data?.runs.find((run) => run.status !== "running"),
    busy,
    start: (parts?: string[]) => act("/heartbeat/run", parts ? { parts } : {}, "The heartbeat didn't start."),
    stop: () => act("/heartbeat/stop", {}, "The heartbeat didn't stop."),
  };
}

export const useParts = () => useSWR<HeartbeatPart[]>("/heartbeat/parts");

/** Findings nobody has looked at, newest run first. */
export const newFindings = (runs: HeartbeatRun[] | undefined) => (runs ?? []).flatMap((run) => run.findings.filter((finding) => finding.state === "new"));
