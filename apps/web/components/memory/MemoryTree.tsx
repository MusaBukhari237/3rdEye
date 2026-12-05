"use client";

import type { MemoryNode } from "@thirdeye/contract";
import { type FormEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import { ChevronIcon, DotsIcon, FolderIcon, NoteIcon, PlusIcon } from "@/components/icons";
import { folderLabel, noteLabel, validMemoryName, type TreeNode } from "@/lib/memory";

export type MenuRequest = { node: MemoryNode; x: number; y: number; add?: boolean; trigger: HTMLElement };
export interface TreeActions {
  selected: string | null;
  renaming: string | null;
  expanded: ReadonlySet<string>;
  open: (path: string) => void;
  menu: (request: MenuRequest) => void;
  rename: (node: MemoryNode, name: string) => Promise<boolean>;
  cancelRename: () => void;
  move: (from: string, folder: string) => void;
}

const MIME = "text/thirdeye-memory";
export function acceptMemoryDrop(event: React.DragEvent, action: (from: string) => void) {
  if (!event.dataTransfer.types.includes(MIME)) return;
  event.preventDefault();
  event.stopPropagation();
  const path = event.dataTransfer.getData(MIME);
  if (path) action(path);
}

export function MemoryTreeRow({ node, depth, actions }: { node: TreeNode; depth: number; actions: TreeActions }) {
  const folder = node.kind === "folder";
  const title = folder ? folderLabel(node.name) : node.kind === "note" ? noteLabel(node.name) : node.name;
  const [expanded, setExpanded] = useState(depth === 0);
  const [over, setOver] = useState(false);
  const holding = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const held = useRef(false);
  const selected = node.path === actions.selected;
  const open = expanded || actions.expanded.has(node.path);
  const renaming = actions.renaming === node.path;

  function cancelHold() {
    if (!holding.current) return;
    clearTimeout(holding.current.timer);
    holding.current = null;
  }
  useEffect(() => cancelHold, []);

  function heldDown(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" || event.button !== 0 || (event.target as HTMLElement).closest("[data-tree-action], input")) return;
    held.current = false;
    const { clientX: x, clientY: y, currentTarget: trigger } = event;
    holding.current = { x, y, timer: setTimeout(() => { held.current = true; actions.menu({ node, x, y, trigger }); }, 520) };
  }

  return <li>
    <div className={"memory-tree-row" + (selected ? " memory-tree-selected" : "") + (over ? " memory-tree-over" : "")}
      style={{ paddingInlineStart: Math.min(depth, 9) * .57 + "rem" }}
      onContextMenu={(event) => {
        if (node.kind === "file") return;
        event.preventDefault();
        cancelHold();
        actions.menu({ node, x: event.clientX, y: event.clientY, trigger: event.currentTarget });
      }}
      onPointerDown={heldDown}
      onPointerMove={(event) => { if (holding.current && Math.hypot(event.clientX - holding.current.x, event.clientY - holding.current.y) > 8) cancelHold(); }}
      onPointerUp={cancelHold} onPointerCancel={cancelHold} onPointerLeave={cancelHold}
      draggable={node.kind !== "file" && !renaming}
      onDragStart={(event) => { event.dataTransfer.setData(MIME, node.path); event.dataTransfer.effectAllowed = "move"; }}
      onDragOver={(event) => {
        if (!folder || !event.dataTransfer.types.includes(MIME)) return;
        event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = "move"; setOver(true);
      }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false); }}
      onDrop={(event) => { setOver(false); if (folder) acceptMemoryDrop(event, (path) => { actions.move(path, node.path); setExpanded(true); }); }}
    >
      {renaming ? <Rename node={node} actions={actions} /> : <>
        <button type="button" className="memory-tree-title" aria-current={selected ? "page" : undefined} aria-expanded={folder ? open : undefined} disabled={node.kind === "file"} onClick={() => {
          if (held.current) { held.current = false; return; }
          if (folder) setExpanded(!open); else actions.open(node.path);
        }}>
          {folder ? <ChevronIcon width={15} height={15} className={open ? "rotate-90" : ""} /> : <NoteIcon width={16} height={16} />}
          <span className="truncate">{title}</span>
        </button>
        {folder && <span className="memory-tree-count">{node.children.length}</span>}
        {folder && <button type="button" className="icon-btn memory-tree-action" data-tree-action aria-label={"Add in " + title} onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          actions.menu({ node, x: box.left, y: box.bottom, add: true, trigger: event.currentTarget });
        }}><PlusIcon width={16} height={16} /></button>}
        {node.kind !== "file" && <button type="button" className="icon-btn memory-tree-action" data-tree-action aria-label={"More for " + title} onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          actions.menu({ node, x: box.left, y: box.bottom, trigger: event.currentTarget });
        }}><DotsIcon width={17} height={17} /></button>}
      </>}
    </div>
    {folder && open && <ul>{node.children.map((child) => <MemoryTreeRow key={child.path} node={child} depth={depth + 1} actions={actions} />)}</ul>}
  </li>;
}

function Rename({ node, actions }: { node: MemoryNode; actions: TreeActions }) {
  const [name, setName] = useState(node.kind === "note" ? node.name.replace(/\.md$/i, "") : node.name);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!validMemoryName(name) || busy) return;
    setBusy(true);
    if (!await actions.rename(node, name)) setBusy(false);
  }
  return <form onSubmit={save} className="flex min-w-0 flex-1" onKeyDown={(event) => { if (event.key === "Escape") actions.cancelRename(); }}>
    <input ref={input} value={name} onChange={(event) => setName(event.target.value)} aria-label="New name" className="field min-w-0" maxLength={120} />
    <button className="btn" type="submit" disabled={!validMemoryName(name) || busy}>Save</button>
    <button className="icon-btn" type="button" aria-label="Cancel rename" onClick={actions.cancelRename}>×</button>
  </form>;
}

export function RootFolderIcon() {
  return <FolderIcon width={17} height={17} className="text-muted" />;
}

