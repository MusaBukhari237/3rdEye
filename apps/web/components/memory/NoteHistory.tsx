"use client";

import type { MemoryNode, MemoryVersion } from "@thirdeye/contract";
import { useState } from "react";
import useSWR from "swr";
import { Sheet } from "@/components/Sheet";
import { Loading, LoadError } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { useSettings } from "@/lib/hooks";
import { isReadme, noteLabel } from "@/lib/memory";
import { formatWhen } from "@/lib/time";

export function NoteHistory({ node, nodes, close, restored }: { node: MemoryNode; nodes: MemoryNode[]; close: () => void; restored: () => void }) {
  const { timezone } = useSettings();
  const [path, setPath] = useState(node.kind === "note" ? node.path : "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const { data, error, mutate } = useSWR<MemoryVersion[]>(path ? "/memory/history?path=" + encodeURIComponent(path) : null);
  const notes = nodes.filter((item) => item.kind === "note" && !isReadme(item.path) && item.path.startsWith(node.path + "/"));
  return <Sheet label="Earlier versions" onClose={close}>
    {node.kind === "folder" && (notes.length ? <label className="mb-3 block"><span className="label">Choose a note in this folder</span><select className="field" value={path} onChange={(event) => setPath(event.target.value)}><option value="">Choose a note</option>{notes.map((item) => <option value={item.path} key={item.path}>{noteLabel(item.path.slice(node.path.length + 1))}</option>)}</select></label> : <p className="text-muted">This folder has no notes.</p>)}
    {error && <LoadError onRetry={() => void mutate()} message={errorMessage(error)} />}
    {path && !data && !error && <Loading rows={2} />}
    {data?.length === 0 && <p className="text-muted">No earlier versions yet.</p>}
    <ul className="space-y-2">{data?.map((item) => <li className="tile flex flex-wrap items-center gap-2 p-3" key={item.id}>
      <div className="min-w-0 flex-1"><div>{formatWhen(item.at, timezone)}</div><div className="text-sm text-muted wrap-anywhere">{item.message} · {item.author}</div></div>
      <button className="btn" type="button" disabled={busy} onClick={() => {
        setBusy(true);
        setProblem("");
        void api("/memory/restore", { method: "POST", body: { path, id: item.id } }).then(() => { restored(); close(); })
          .catch((cause: unknown) => setProblem(errorMessage(cause))).finally(() => setBusy(false));
      }}>Bring back</button>
    </li>)}</ul>
    {problem && <p className="mt-2 text-sm text-danger" role="alert">{problem}</p>}
  </Sheet>;
}

