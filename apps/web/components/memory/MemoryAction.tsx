"use client";

import type { MemoryNode } from "@thirdeye/contract";
import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { errorMessage } from "@/lib/api";
import { folderLabel, joinPath, parentPath, validMemoryName } from "@/lib/memory";

export type Action = { kind: "note" | "folder"; folder: string } | { kind: "delete" | "move"; node: MemoryNode };

export function MemoryAction({ action, nodes, close, create, remove, relocate }: {
  action: Action;
  nodes: MemoryNode[];
  close: () => void;
  create: (kind: "note" | "folder", folder: string, name: string) => Promise<void>;
  remove: (node: MemoryNode) => Promise<void>;
  relocate: (node: MemoryNode, to: string) => Promise<boolean>;
}) {
  const [folder, setFolder] = useState("folder" in action ? action.folder : parentPath(action.node.path));
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const folders = nodes.filter((item) => item.kind === "folder" && (action.kind !== "move" || (item.path !== action.node.path && !item.path.startsWith(action.node.path + "/"))));
  const label = { note: "New note", folder: "New folder", move: "Move", delete: "Delete" }[action.kind];
  return <Sheet label={label} onClose={() => { if (!busy) close(); }} width="30rem">
    <form className="space-y-4" onSubmit={async (event) => {
      event.preventDefault();
      if (busy) return;
      setBusy(true);
      setProblem("");
      try {
        if (action.kind === "delete") await remove(action.node);
        else if (action.kind === "move") {
          if (!await relocate(action.node, joinPath(folder, action.node.name))) return;
        } else await create(action.kind, folder, name);
        close();
      } catch (cause) {
        setProblem(errorMessage(cause));
      } finally { setBusy(false); }
    }}>
      {action.kind === "delete" ? <p>Move “{action.node.name}” to the trash?{action.node.kind === "folder" && " Everything inside moves with it."}</p> : <>
        {"folder" in action && <label className="block"><span className="label">Name</span><input value={name} onChange={(event) => setName(event.target.value)} data-autofocus className="field" maxLength={120} required /></label>}
        <label className="block"><span className="label">Folder</span><select data-autofocus={action.kind === "move" ? "" : undefined} className="field" value={folder} onChange={(event) => setFolder(event.target.value)}>
          <option value="">All notes</option>
          {folders.map((item) => <option value={item.path} key={item.path}>{item.path.split("/").map(folderLabel).join(" / ")}</option>)}
        </select></label>
      </>}
      {problem && <p role="alert" className="text-sm text-danger">{problem}</p>}
      <button type="submit" className={"btn w-full " + (action.kind === "delete" ? "btn-danger-solid" : "btn-primary")} disabled={busy || ("folder" in action && !validMemoryName(name))}>{action.kind === "delete" ? "Move to trash" : action.kind === "move" ? "Move here" : action.kind === "folder" ? "Create folder" : "Create note"}</button>
    </form>
  </Sheet>;
}

