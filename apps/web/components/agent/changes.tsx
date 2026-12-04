"use client";

import type { Activity } from "@thirdeye/contract";
import { useCallback, useState } from "react";
import { useSWRConfig } from "swr";
import { api, errorMessage } from "@/lib/api";
import { KEYS } from "@/lib/hooks";
import { CheckIcon, UndoIcon } from "../icons";
import { useToast } from "../Toast";
import { Spinner } from "../ui";

const AGENT_DATA = ["/activity", "/memory", "/library", "/heartbeat"];

/** Reloads everything an agent may have touched. */
export function useRefreshData() {
  const { mutate } = useSWRConfig();
  return useCallback(
    () =>
      mutate(
        (key) =>
          typeof key === "string" &&
          (key === KEYS.todos || key === KEYS.today || key === KEYS.captures || AGENT_DATA.some((root) => key.startsWith(root))),
      ),
    [mutate],
  );
}

/** One thing an agent did, with Undo. */
export function Change({ activity, meta, onOpen }: { activity: Activity; meta?: string; onOpen?: () => void }) {
  const [undone, setUndone] = useState(false);
  const [busy, setBusy] = useState(false);
  const refresh = useRefreshData();
  const toast = useToast();
  const gone = undone || !!activity.undone_at;

  async function undo() {
    setBusy(true);
    try {
      await api<Activity>(`/activity/${encodeURIComponent(activity.id)}/undo`, { method: "POST" });
      setUndone(true);
      await refresh();
    } catch (error) {
      toast({ message: `Not undone. ${errorMessage(error)}`, tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  const text = (
    <>
      <span className={`block truncate text-sm ${gone ? "text-muted line-through" : ""}`}>{activity.title}</span>
      {meta && <span className="block truncate text-xs text-muted">{meta}</span>}
    </>
  );

  return (
    <li className="tile flex min-h-12 items-center gap-3 rounded-2xl py-1 pr-1 pl-3">
      <span className={`grid size-6 shrink-0 place-items-center rounded-full ${gone ? "bg-surface-2 text-muted" : "bg-lime text-black"}`}>
        {gone ? <UndoIcon width={13} height={13} /> : <CheckIcon width={14} height={14} strokeWidth={3} />}
      </span>
      {onOpen && !gone ? (
        <button type="button" onClick={onOpen} className="min-w-0 flex-1 py-1.5 text-left hover:underline">
          {text}
        </button>
      ) : (
        <span className="min-w-0 flex-1 py-1.5">{text}</span>
      )}
      {gone ? (
        <span className="px-3 text-sm text-muted">Undone</span>
      ) : (
        activity.can_undo && (
          <button type="button" disabled={busy} onClick={undo} aria-label={`Undo: ${activity.title}`} className="btn btn-quiet px-3 text-accent!">
            {busy ? <Spinner /> : "Undo"}
          </button>
        )
      )}
    </li>
  );
}
