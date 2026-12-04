"use client";

import type { MemoryGraph, MemoryLink, MemoryNode, MemoryNote, MemoryVersion } from "@thirdeye/contract";
import { type CSSProperties, type FormEvent, useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { askAgent } from "@/components/agent/Dock";
import { BackIcon, BrainIcon, ChevronIcon, DotsIcon, FolderIcon, NoteIcon, PlusIcon, SearchIcon, SparkIcon, TrashIcon } from "@/components/icons";
import { MemoryMap } from "@/components/memory/MemoryMap";
import { NoteEditor, type SaveState } from "@/components/memory/NoteEditor";
import { Menu, MenuItem } from "@/components/Menu";
import { Sheet } from "@/components/Sheet";
import { useToast } from "@/components/Toast";
import { Loading, LoadError, Page } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { KEYS, useNow, useSettings, useUrlSelection } from "@/lib/hooks";
import { buildTree, folderLabel, knowledgeOnly, noteLabel, resolveNote, type TreeNode } from "@/lib/memory";
import { formatWhen } from "@/lib/time";

const noteKey = (path: string) => `/memory/note?path=${encodeURIComponent(path)}`;

function Branch({ node, current, onOpen, depth = 0 }: { node: TreeNode; current: string | null; onOpen: (path: string) => void; depth?: number }) {
  const inside = !!current?.startsWith(`${node.path}/`);
  const [open, setOpen] = useState(depth === 0 || inside);
  useEffect(() => {
    if (inside) setOpen(true);
  }, [inside]);
  const pad = { paddingLeft: `${0.75 + depth * 0.9}rem` };

  if (node.kind !== "folder") {
    const on = current === node.path;
    return (
      <li>
        <button
          type="button"
          aria-current={on ? "page" : undefined}
          disabled={node.kind === "file"}
          onClick={() => onOpen(node.path)}
          style={pad}
          className={`flex min-h-10 w-full items-center gap-2 rounded-xl pr-3 text-left text-[0.9375rem] ${on ? "bg-ink text-ink-fg" : "hover:bg-surface-2 disabled:text-muted"}`}
        >
          <NoteIcon width={17} height={17} className="shrink-0 opacity-70" />
          <span className="truncate">{node.kind === "note" ? noteLabel(node.name) : node.name}</span>
        </button>
      </li>
    );
  }
  return (
    <li>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} style={pad} className="flex min-h-10 w-full items-center gap-2 rounded-xl pr-3 text-left font-medium hover:bg-surface-2">
        <ChevronIcon width={14} height={14} className={`shrink-0 text-muted transition-transform ${open ? "rotate-90" : ""}`} />
        <span className="truncate">{folderLabel(node.name)}</span>
        <span className="num ml-auto text-xs text-muted">{node.children.length || ""}</span>
      </button>
      {open && (
        <ul>
          {node.children.map((child) => (
            <Branch key={child.path} node={child} current={current} onOpen={onOpen} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  );
}

function Sidebar({ nodes, current, onOpen, onNew }: { nodes: MemoryNode[] | undefined; current: string | null; onOpen: (path: string) => void; onNew: () => void }) {
  const [q, setQ] = useState("");
  const [needle, setNeedle] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setNeedle(q.trim()), 200);
    return () => clearTimeout(timer);
  }, [q]);
  const results = useSWR<MemoryLink[]>(needle.length > 1 ? `/memory/search?q=${encodeURIComponent(needle)}` : null, { keepPreviousData: true });
  const roots = useMemo(() => buildTree(nodes ?? []), [nodes]);

  return (
    <aside aria-label="Notes" className="card flex min-h-0 flex-col p-2.5">
      <div className="mb-2 flex shrink-0 gap-1">
        <label className="flex min-w-0 flex-1 items-center gap-2 rounded-full bg-surface-2 pl-3.5">
          <SearchIcon width={17} height={17} className="shrink-0 text-muted" />
          <span className="sr-only">Search notes</span>
          <input className="min-h-11 w-full min-w-0 bg-transparent outline-none" placeholder="Search" value={q} onChange={(event) => setQ(event.target.value)} />
        </label>
        <button type="button" className="icon-btn bg-surface-2" aria-label="New note" title="New note" onClick={onNew}>
          <PlusIcon width={19} height={19} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {needle.length > 1 ? (
          <ul>
            {results.data?.map((hit) => (
              <li key={hit.path}>
                <button type="button" onClick={() => onOpen(hit.path)} className="w-full rounded-xl px-3 py-2 text-left hover:bg-surface-2">
                  <span className="block truncate font-medium">{hit.title}</span>
                  <span className="line-clamp-2 text-sm text-muted">{hit.excerpt}</span>
                </button>
              </li>
            ))}
            {results.data?.length === 0 && <li className="p-4 text-center text-sm text-muted">Nothing found.</li>}
          </ul>
        ) : (
          <ul>
            {roots.map((node) => (
              <Branch key={node.path} node={node} current={current} onOpen={onOpen} />
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}

function Overview({ nodes, onOpen }: { nodes: MemoryNode[]; onOpen: (path: string) => void }) {
  const graph = useSWR<MemoryGraph>(KEYS.memoryGraph);
  const { timezone } = useSettings();
  const now = useNow();
  const map = useMemo(() => (graph.data ? knowledgeOnly(graph.data) : null), [graph.data]);
  const notes = nodes.filter((n) => n.kind === "note");
  const recent = [...notes].sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, 6);
  const rules = resolveNote("10-me/rules", nodes);

  return (
    <div className="grid min-h-0 gap-3 @xl:grid-cols-[1fr_15rem] @4xl:grid-cols-[1fr_19rem] @4xl:gap-4">
      <section aria-label="Map of your notes" className="card rise flex min-h-[26rem] flex-col p-5">
        <h2 className="text-lg font-medium">How it all connects</h2>
        <div className="min-h-0 flex-1">
          {graph.error && <LoadError message={errorMessage(graph.error)} onRetry={() => void graph.mutate()} />}
          {map && map.nodes.length > 0 && <MemoryMap graph={map} onOpen={onOpen} />}
        </div>
      </section>
      <div className="flex min-h-0 flex-col gap-3 @4xl:gap-4">
        {rules && (
          <button type="button" onClick={() => onOpen(rules)} className="pic pic-lift rise min-h-44 rounded-[1.75rem] text-left" style={{ "--a": "#4b43e8", "--i": 1 } as CSSProperties}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/art/document.webp" alt="" className="object-[center_30%]!" />
            <span className="flex h-full min-h-44 flex-col justify-end p-5">
              <span className="text-xl font-medium">Your rules</span>
              <span className="text-sm text-white/90">What every agent reads before it acts</span>
            </span>
          </button>
        )}
        <section className="card rise min-h-0 flex-1 overflow-y-auto p-2.5" style={{ "--i": 2 } as CSSProperties}>
          <h2 className="px-2.5 pt-2 pb-1 text-lg font-medium">Changed lately</h2>
          <ul>
            {recent.map((note) => (
              <li key={note.path}>
                <button type="button" onClick={() => onOpen(note.path)} className="w-full rounded-2xl px-2.5 py-2 text-left hover:bg-surface-2">
                  <span className="block truncate">{noteLabel(note.name)}</span>
                  <span className="block truncate text-sm text-muted">
                    {formatWhen(note.updated, timezone, now)} in {folderLabel(note.path.split("/").at(-2) ?? "Notes")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

function NewNote({ nodes, folders, onClose, onCreated }: { nodes: MemoryNode[]; folders: string[]; onClose: () => void; onCreated: (note: MemoryNote) => void }) {
  const [name, setName] = useState("");
  const [folder, setFolder] = useState(folders.find((f) => f.includes("inbox")) ?? folders[0] ?? "");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  async function create(event: FormEvent) {
    event.preventDefault();
    const title = name.trim();
    if (!title) return;
    if (/[\\/:*?"<>|#^[\]]/.test(title)) return setProblem('A name can\'t have \\ / : * ? " < > | # ^ [ or ]');
    const path = `${folder ? `${folder}/` : ""}${title}.md`;
    if (nodes.some((n) => n.path.toLowerCase() === path.toLowerCase())) return setProblem("There is already a note with this name here.");
    setBusy(true);
    try {
      onCreated(await api<MemoryNote>("/memory/note", { method: "PUT", body: { path, content: `# ${title}\n` } }));
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet label="New note" onClose={onClose} width="28rem">
      <form onSubmit={create} className="space-y-4">
        <label className="block">
          <span className="label">Name</span>
          <input className="field" data-autofocus value={name} maxLength={120} onChange={(event) => { setName(event.target.value); setProblem(""); }} />
        </label>
        <label className="block">
          <span className="label">Folder</span>
          <select className="field" value={folder} onChange={(event) => setFolder(event.target.value)}>
            {folders.map((path) => (
              <option key={path} value={path}>
                {path.split("/").map(folderLabel).join(" / ")}
              </option>
            ))}
            <option value="">No folder</option>
          </select>
        </label>
        {problem && <p role="alert" className="text-sm text-danger">{problem}</p>}
        <button type="submit" className="btn btn-primary min-h-12 w-full" disabled={!name.trim() || busy}>
          Create note
        </button>
      </form>
    </Sheet>
  );
}

function History({ path, onClose, onRestored }: { path: string; onClose: () => void; onRestored: () => void }) {
  const { data, error, mutate } = useSWR<MemoryVersion[]>(`/memory/history?path=${encodeURIComponent(path)}`);
  const { timezone } = useSettings();
  const now = useNow();
  const toast = useToast();
  return (
    <Sheet label="Earlier versions" onClose={onClose}>
      {error && <LoadError message={errorMessage(error)} onRetry={() => void mutate()} />}
      {!data && !error && <Loading />}
      <ul className="space-y-2">
        {data?.map((version, i) => (
          <li key={version.id} className="tile flex items-center gap-3 px-4 py-2">
            <span className="min-w-0 flex-1">
              <span className="block">{formatWhen(version.at, timezone, now)}</span>
              <span className="block truncate text-sm text-muted">
                {version.author}: {version.message}
              </span>
            </span>
            {i > 0 && (
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  try {
                    await api("/memory/restore", { method: "POST", body: { path, id: version.id } });
                    onRestored();
                  } catch (cause) {
                    toast({ message: `Not restored. ${errorMessage(cause)}`, tone: "error" });
                  }
                }}
              >
                Bring back
              </button>
            )}
          </li>
        ))}
        {data?.length === 0 && <li className="text-muted">No earlier versions yet.</li>}
      </ul>
    </Sheet>
  );
}

const SAVE_TEXT: Record<SaveState, string> = { saved: "Saved", saving: "Saving…", unsaved: "Not saved yet", conflict: "Needs your choice" };

function NotePane({ path, nodes, onOpen, onClose, onChanged }: { path: string; nodes: MemoryNode[]; onOpen: (path: string) => void; onClose: () => void; onChanged: () => void }) {
  const { data, error, mutate } = useSWR<MemoryNote>(noteKey(path), { refreshInterval: 20_000 });
  const graph = useSWR<MemoryGraph>(KEYS.memoryGraph);
  const { timezone } = useSettings();
  const toast = useToast();
  const now = useNow();
  const [state, setState] = useState<SaveState>("saved");
  const [history, setHistory] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [version, setVersion] = useState(0);
  const names = useMemo(() => nodes.filter((n) => n.kind === "note" && n.path !== path).map((n) => n.name.replace(/\.md$/, "")), [nodes, path]);

  // Only this note and what touches it.
  const around = useMemo<MemoryGraph | null>(() => {
    if (!graph.data) return null;
    const edges = graph.data.edges.filter((e) => e.includes(path));
    const near = new Set([path, ...edges.flat()]);
    return near.size > 1 ? { edges, nodes: graph.data.nodes.filter((n) => near.has(n.path)) } : null;
  }, [graph.data, path]);

  async function remove() {
    try {
      await api(noteKey(path), { method: "DELETE" });
      toast({ message: "Moved to the vault’s .trash folder" });
      onChanged();
      onClose();
    } catch (cause) {
      toast({ message: `Not deleted. ${errorMessage(cause)}`, tone: "error" });
    }
  }

  return (
    <div className="grid min-h-0 gap-3 @4xl:grid-cols-[1fr_18rem] @4xl:gap-4">
      <article className="card rise flex min-h-0 flex-col">
        <header className="flex shrink-0 items-center gap-1 border-b border-line py-1.5 pr-1.5 pl-2">
          <button type="button" className="icon-btn" aria-label="Back to the map" title="Back to the map" onClick={onClose}>
            <BackIcon width={19} height={19} />
          </button>
          <span className="min-w-0 flex-1 truncate text-sm text-muted">
            {path.split("/").slice(0, -1).map(folderLabel).join(" / ") || "Notes"}
          </span>
          <span role="status" className={`px-2 text-sm ${state === "saved" ? "text-muted" : state === "saving" ? "text-accent" : "text-warn"}`}>
            {data ? SAVE_TEXT[state] : ""}
          </span>
          <Menu label="More" trigger={<DotsIcon width={20} height={20} />}>
            {(close) => (
              <>
                <MenuItem onClick={() => { close(); askAgent("In this note, "); }}>
                  <SparkIcon width={18} height={18} /> Ask the agent
                </MenuItem>
                <MenuItem onClick={() => { close(); setHistory(true); }}>
                  <BackIcon width={18} height={18} /> Earlier versions
                </MenuItem>
                <MenuItem danger onClick={() => { close(); setConfirm(true); }}>
                  <TrashIcon width={18} height={18} /> Delete
                </MenuItem>
              </>
            )}
          </Menu>
        </header>
        {confirm && (
          <div className="flex flex-wrap items-center gap-2 bg-danger-soft px-5 py-3">
            <span className="min-w-0 flex-1 font-medium">Delete this note?</span>
            <button type="button" className="btn" onClick={() => setConfirm(false)}>
              Keep
            </button>
            <button type="button" className="btn btn-danger-solid" onClick={() => void remove()}>
              Delete
            </button>
          </div>
        )}
        <div className="@container min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-3xl px-5 py-6 @2xl:px-14 @2xl:py-9">
            {error && <LoadError message={errorMessage(error)} onRetry={() => void mutate()} />}
            {!data && !error && <Loading />}
            {data && <NoteEditor key={`${path}-${version}`} note={data} noteNames={names} onState={setState} />}
          </div>
        </div>
      </article>

      <div className="flex min-h-0 flex-col gap-3 md:hidden @4xl:flex! @4xl:gap-4">
        {around && (
          <section aria-label="Connections" className="card rise h-64 shrink-0 p-3" style={{ "--i": 1 } as CSSProperties}>
            <MemoryMap graph={around} current={path} legend={false} onOpen={onOpen} />
          </section>
        )}
        <section className="card rise min-h-0 flex-1 overflow-y-auto p-2.5" style={{ "--i": 2 } as CSSProperties}>
          <h2 className="px-2.5 pt-2 pb-1 text-lg font-medium">Mentioned in</h2>
          <ul>
            {data?.backlinks.map((link) => (
              <li key={link.path}>
                <button type="button" onClick={() => onOpen(link.path)} className="w-full rounded-2xl px-2.5 py-2 text-left hover:bg-surface-2">
                  <span className="block font-medium">{link.title}</span>
                  <span className="line-clamp-3 text-sm text-muted">{link.excerpt}</span>
                </button>
              </li>
            ))}
          </ul>
          {data && data.backlinks.length === 0 && <p className="px-2.5 py-1 text-sm text-muted">No other note links here yet.</p>}
          {data && <p className="px-2.5 pt-3 pb-1 text-sm text-muted">Changed {formatWhen(data.updated, timezone, now)}</p>}
        </section>
      </div>

      {history && (
        <History
          path={path}
          onClose={() => setHistory(false)}
          onRestored={async () => {
            setHistory(false);
            await mutate();
            setVersion((v) => v + 1);
            onChanged();
          }}
        />
      )}
    </div>
  );
}

export function MemoryView() {
  const tree = useSWR<MemoryNode[]>(KEYS.memoryTree, { refreshInterval: 30_000 });
  const { selected, open, close } = useUrlSelection("note");
  const [creating, setCreating] = useState(false);
  const nodes = tree.data;
  const path = useMemo(() => (selected && nodes ? resolveNote(selected, nodes) : null), [selected, nodes]);
  // [[Links]] carry a name. The address should hold the real path, which is also what the agent is told.
  useEffect(() => {
    if (path && path !== selected) open(path);
  }, [path, selected, open]);
  const folders = useMemo(() => (nodes ?? []).filter((n) => n.kind === "folder").map((n) => n.path), [nodes]);
  const count = nodes?.filter((n) => n.kind === "note").length;

  return (
    <Page title="Memory" aside={count === undefined ? null : `${count} notes`}>
      {tree.error && <LoadError message={errorMessage(tree.error)} onRetry={() => void tree.mutate()} />}
      {!nodes && !tree.error && <Loading rows={5} />}
      {nodes && (
        <div className="@container">
          <div className="grid gap-3 @4xl:h-[calc(100dvh-15rem)] @4xl:min-h-[34rem] @4xl:grid-cols-[17rem_1fr] @4xl:gap-4 xl:@4xl:h-[calc(100dvh-12.5rem)]">
            <div className={`grid min-h-0 ${path ? "max-md:hidden" : ""}`}>
              <Sidebar nodes={nodes} current={path} onOpen={open} onNew={() => setCreating(true)} />
            </div>
            <div className="@container grid min-h-0">
              {path ? (
                <NotePane key={path} path={path} nodes={nodes} onOpen={open} onClose={close} onChanged={() => void tree.mutate()} />
              ) : selected ? (
                <div className="card grid place-items-center p-10 text-center">
                  <div>
                    <BrainIcon width={36} height={36} className="mx-auto mb-3 text-muted" />
                    <p className="mb-4">There is no note called “{selected}” yet.</p>
                    <div className="flex justify-center gap-2">
                      <button type="button" className="btn" onClick={close}>
                        Back
                      </button>
                      <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
                        New note
                      </button>
                    </div>
                  </div>
                </div>
              ) : count === 0 ? (
                <div className="card grid place-items-center p-10 text-center">
                  <div>
                    <FolderIcon width={36} height={36} className="mx-auto mb-3 text-muted" />
                    <p className="mb-4">No notes yet. Write one, or tell the agent something to remember.</p>
                    <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
                      New note
                    </button>
                  </div>
                </div>
              ) : (
                <Overview nodes={nodes} onOpen={open} />
              )}
            </div>
          </div>
        </div>
      )}
      {creating && (
        <NewNote
          nodes={nodes ?? []}
          folders={folders}
          onClose={() => setCreating(false)}
          onCreated={async (note) => {
            setCreating(false);
            await tree.mutate();
            open(note.path);
          }}
        />
      )}
    </Page>
  );
}
