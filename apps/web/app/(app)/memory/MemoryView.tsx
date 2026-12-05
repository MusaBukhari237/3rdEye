"use client";

import type { MemoryLink, MemoryNode, MemoryNote } from "@thirdeye/contract";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { BackIcon, BrainIcon, ClipIcon, ClockIcon, DotsIcon, ExternalIcon, FolderIcon, NoteIcon, PencilIcon, PlusIcon, SearchIcon, TrashIcon } from "@/components/icons";
import { LiveMap } from "@/components/memory/LiveMap";
import { NoteEditor, type SaveState } from "@/components/memory/NoteEditor";
import { acceptMemoryDrop, MemoryTreeRow, RootFolderIcon, type MenuRequest } from "@/components/memory/MemoryTree";
import { MemoryAction, type Action } from "@/components/memory/MemoryAction";
import { NoteHistory } from "@/components/memory/NoteHistory";
import { TreeMenu, type TreeOption } from "@/components/memory/TreeMenu";
import { useToast } from "@/components/Toast";
import { Empty, Loading, LoadError, Page } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { KEYS, useUrlSelection } from "@/lib/hooks";
import { buildTree, copyPath, folderLabel, isReadme, joinPath, noteLabel, parentPath, resolveNote, validMemoryName } from "@/lib/memory";
import { useCommand } from "@/lib/shortcuts";

const noteKey = (path: string) => "/memory/note?path=" + encodeURIComponent(path);
const SAVE_TEXT: Record<SaveState, string> = { saved: "Saved", saving: "Saving…", unsaved: "Not saved yet", conflict: "Needs your choice" };
const ROOT: MemoryNode = { kind: "folder", path: "", name: "Notes", updated: "" };

export function MemoryView() {
  const tree = useSWR<MemoryNode[]>(KEYS.memoryTree);
  const { mutate } = useSWRConfig();
  const { selected, open, close } = useUrlSelection("note");
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"map" | "notes">("map");
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [mapFocus, setMapFocus] = useState<string | null>(null);
  const [history, setHistory] = useState<MemoryNode | null>(null);
  const [version, setVersion] = useState(0);
  const [expandedFolder, setExpandedFolder] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const nodes = useMemo(() => tree.data ?? [], [tree.data]);
  const path = useMemo(() => selected ? resolveNote(selected, nodes) : null, [nodes, selected]);
  const folderLink = useMemo(() => nodes.find((node) => node.kind === "folder" && node.path === selected), [nodes, selected]);
  const treeNodes = useMemo(() => buildTree(nodes.filter((node) => !isReadme(node.path))), [nodes]);
  const index = useMemo(() => new Map(nodes.map((node) => [node.path, node])), [nodes]);
  const noteNames = useMemo(() => nodes.filter((node) => node.kind === "note" && node.path !== path && !isReadme(node.path)).map((node) => node.name.replace(/\.md$/i, "")), [nodes, path]);
  const term = useDeferredValue(query.trim());
  const search = useSWR<MemoryLink[]>(term ? "/memory/search?q=" + encodeURIComponent(term) : null);
  const matches = useMemo(() => new Set(search.data?.map((hit) => hit.path)), [search.data]);
  const note = useSWR<MemoryNote>(path ? noteKey(path) : null);
  const opened = useMemo(() => {
    const parents = new Set<string>();
    for (let parent = expandedFolder || parentPath(path || folderLink?.path || ""); parent; parent = parentPath(parent)) parents.add(parent);
    return parents;
  }, [expandedFolder, path, folderLink?.path]);

  useEffect(() => {
    if (path && path !== selected) open(path);
  }, [path, selected, open]);
  useEffect(() => { setSaveState("saved"); }, [path]);

  function openNote(next: string) {
    setExpandedFolder("");
    setTab("map");
    open(next);
  }
  function refresh() {
    void tree.mutate();
    void mutate(KEYS.memoryGraph);
    void mutate((key) => typeof key === "string" && key.startsWith("/memory/search"));
  }
  function editable(node: MemoryNode) {
    if (!path || !(node.path === path || path.startsWith(node.path + "/")) || saveState === "saved") return true;
    toast({ message: "Wait for the note to save, then try again.", tone: "error" });
    return false;
  }
  async function relocate(node: MemoryNode, to: string) {
    if (to === node.path) return true;
    if (!editable(node)) return false;
    if (to.startsWith(node.path + "/") || nodes.some((item) => item.path !== node.path && item.path.toLowerCase() === to.toLowerCase())) {
      toast({ message: "Choose an empty name outside this folder.", tone: "error" });
      return false;
    }
    try {
      await api("/memory/move", { method: "POST", body: { from: node.path, to } });
      await tree.mutate();
      refresh();
      setExpandedFolder(parentPath(to));
      if (selected === node.path || selected?.startsWith(node.path + "/")) open(to + selected.slice(node.path.length));
      return true;
    } catch (cause) {
      toast({ message: "Couldn’t move it. " + errorMessage(cause), tone: "error" });
      return false;
    }
  }
  async function create(kind: "note" | "folder", folder: string, name: string) {
    const raw = name.trim();
    const title = kind === "note" ? raw.replace(/\.md$/i, "") : raw;
    if (!validMemoryName(title)) throw new Error("Enter a name without slashes or special characters.");
    const next = joinPath(folder, kind === "note" ? title + ".md" : title);
    if (nodes.some((item) => item.path.toLowerCase() === next.toLowerCase())) throw new Error("That name is already used here.");
    if (kind === "note") {
      await api<MemoryNote>("/memory/note", { method: "PUT", body: { path: next, content: "# " + title + "\n" } });
      setQuery("");
      openNote(next);
    } else {
      await api("/memory/folder", { method: "POST", body: { path: next } });
    }
    await tree.mutate();
    setExpandedFolder(kind === "folder" ? next : folder);
    refresh();
  }
  async function remove(node: MemoryNode) {
    if (!editable(node)) throw new Error("The open note is still being saved.");
    const endpoint = node.kind === "folder" ? "/memory/folder?path=" + encodeURIComponent(node.path) : noteKey(node.path);
    const result = await api<{ ok: boolean; activity_id?: string }>(endpoint, { method: "DELETE" });
    if (selected === node.path || selected?.startsWith(node.path + "/")) close();
    refresh();
    toast({
      message: "Moved to the trash.",
      ...(result.activity_id && { actionLabel: "Undo", onAction: () => {
        void api("/activity/" + encodeURIComponent(result.activity_id!) + "/undo", { method: "POST" }).then(refresh).catch((cause: unknown) => toast({ message: "Couldn’t undo. " + errorMessage(cause), tone: "error" }));
      } }),
    });
  }
  async function duplicate(node: MemoryNode) {
    const to = copyPath(node, nodes);
    try {
      await api("/memory/copy", { method: "POST", body: { from: node.path, to } });
      refresh();
      setExpandedFolder(parentPath(to));
      toast({ message: "Copy created." });
    } catch (cause) { toast({ message: "Couldn’t make a copy. " + errorMessage(cause), tone: "error" }); }
  }
  function options(request: MenuRequest): TreeOption[] {
    const { node } = request;
    const folder = node.kind === "folder" ? node.path : parentPath(node.path);
    const list: TreeOption[] = [
      { icon: NoteIcon, label: "New note", run: () => setAction({ kind: "note", folder }) },
      { icon: FolderIcon, label: "New folder", run: () => setAction({ kind: "folder", folder }) },
    ];
    if (request.add || !node.path) return list;
    return [...list,
      { icon: PencilIcon, label: "Rename", run: () => { setQuery(""); setTab("notes"); setExpandedFolder(parentPath(node.path)); setRenaming(node.path); } },
      { icon: ExternalIcon, label: "Move", run: () => setAction({ kind: "move", node }) },
      { icon: PlusIcon, label: "Duplicate", run: () => void duplicate(node) },
      { icon: ClipIcon, label: "Copy link", run: () => {
        const url = new URL("/memory", location.origin);
        url.searchParams.set("note", node.path);
        void navigator.clipboard.writeText(url.href).then(() => toast({ message: "Link copied." })).catch(() => toast({ message: "Couldn’t copy the link.", tone: "error" }));
      } },
      { icon: BrainIcon, label: "Open in the map", run: () => { if (selected) close(); setTab("map"); setMapFocus(node.path); } },
      { icon: ClockIcon, label: "History", run: () => setHistory(node) },
      { icon: TrashIcon, label: "Delete", danger: true, run: () => setAction({ kind: "delete", node }) },
    ];
  }
  useCommand({ id: "memory.new", title: "New note", keys: "Ctrl+Shift+M", run: () => setAction({ kind: "note", folder: parentPath(path ?? "") }) });

  return <><Page fill="pills" title="Memory" aside={tree.data ? nodes.filter((node) => node.kind === "note" && !isReadme(node.path)).length + " notes" : undefined}>
    <div className="memory-layout" data-tab={tab} data-reading={path ? "" : undefined}>
      <div className="memory-mobile-tabs" role="group" aria-label="Memory view">
        <button type="button" className="btn" aria-pressed={tab === "notes"} onClick={() => setTab("notes")}>Notes</button>
        <button type="button" className="btn" aria-pressed={tab === "map"} onClick={() => { if (path) close(); setTab("map"); }}>Map</button>
      </div>
      <aside aria-label="Notes" className="card memory-sidebar">
        <div className="flex shrink-0 items-center gap-1">
          <label className="memory-search">
            <SearchIcon width={17} height={17} />
            <input aria-label="Find notes" placeholder="Find notes" value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <button type="button" className="icon-btn bg-surface-2" aria-label="Add a note or folder" onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            setMenu({ node: ROOT, x: box.left, y: box.bottom, trigger: event.currentTarget, add: true });
          }}><PlusIcon width={19} height={19} /></button>
        </div>
        <div className="memory-tree" onDragOver={(event) => { if (event.dataTransfer.types.includes("text/thirdeye-memory")) event.preventDefault(); }} onDrop={(event) => acceptMemoryDrop(event, (from) => {
          const node = index.get(from);
          if (node) void relocate(node, node.name);
        })}>
          {tree.error && <LoadError message={errorMessage(tree.error)} onRetry={() => void tree.mutate()} />}
          {!tree.data && !tree.error && <Loading rows={3} />}
          {!term && tree.data && <>
            <div className="memory-tree-root"><RootFolderIcon /> <span>All notes</span></div>
            <ul>{treeNodes.map((node) => <MemoryTreeRow key={node.path} node={node} depth={0} actions={{
              selected: path ?? folderLink?.path ?? null, renaming, expanded: opened, menu: setMenu, open: openNote,
              cancelRename: () => setRenaming(null),
              rename: async (item, name) => {
                const suffix = item.kind === "note" && !/\.md$/i.test(name) ? ".md" : "";
                const saved = await relocate(item, joinPath(parentPath(item.path), name.trim() + suffix));
                if (saved) setRenaming(null);
                return saved;
              },
              move: (from, folder) => { const moved = index.get(from); if (moved) void relocate(moved, joinPath(folder, moved.name)); },
            }} />)}</ul>
          </>}
          {term && <>
            {search.error && <LoadError message={errorMessage(search.error)} onRetry={() => void search.mutate()} />}
            {!search.data && !search.error && <Loading rows={2} />}
            <ul>{search.data?.filter((item) => !isReadme(item.path)).map((hit) => <li key={hit.path}><button className="memory-hit" type="button" onClick={() => openNote(hit.path)} onContextMenu={(event) => {
              const node = index.get(hit.path);
              if (!node) return;
              event.preventDefault();
              setMenu({ node, x: event.clientX, y: event.clientY, trigger: event.currentTarget });
            }}><strong className="block truncate">{hit.title}</strong><span className="line-clamp-2 text-sm text-muted">{hit.excerpt}</span></button></li>)}</ul>
            {search.data?.length === 0 && <p className="p-3 text-sm text-muted">No matching notes.</p>}
          </>}
        </div>
      </aside>
      <main className="memory-main">
        {path ? <article className="card memory-note">
          <header className="memory-note-header">
            <button type="button" className="icon-btn" aria-label="Back to the map" onClick={() => { close(); setTab("map"); }}><BackIcon width={19} height={19} /></button>
            <div className="min-w-0 flex-1 truncate text-sm text-muted">{parentPath(path).split("/").filter(Boolean).map(folderLabel).join(" / ") || "Notes"}</div>
            <span className="shrink-0 text-sm text-muted" role="status">{note.data ? SAVE_TEXT[saveState] : ""}</span>
            <button type="button" className="icon-btn" aria-label="Note actions" onClick={(event) => {
              const node = index.get(path);
              if (!node) return;
              const box = event.currentTarget.getBoundingClientRect();
              setMenu({ node, x: box.left, y: box.bottom, trigger: event.currentTarget });
            }}><DotsIcon width={19} height={19} /></button>
          </header>
          <div className="memory-note-content @container">
            <div className="mx-auto max-w-3xl p-4 @2xl:p-9">
              {note.error && <LoadError message={errorMessage(note.error)} onRetry={() => void note.mutate()} />}
              {!note.data && !note.error && <Loading />}
              {note.data && <NoteEditor key={path + ":" + version} note={note.data} noteNames={noteNames} onState={setSaveState} />}
              {!!note.data?.backlinks.length && <section className="border-t border-line pt-4"><h2 className="mb-2 font-medium">Mentioned in</h2>{note.data.backlinks.map((item) => <button className="btn m-0.5 max-w-full truncate" key={item.path} type="button" onClick={() => openNote(item.path)}>{item.title}</button>)}</section>}
            </div>
          </div>
        </article> : selected && !folderLink && tree.data ? <div className="card grid content-center gap-3 p-5"><Empty>No note named {noteLabel(selected)}.</Empty><button type="button" className="btn justify-self-center" onClick={close}>Back to the map</button></div> : <section className="card memory-map-panel" aria-label="Memory map">
          <div className="memory-map-heading"><h2 className="font-medium">Your memory map</h2>{folderLink && <span className="chip">{folderLabel(folderLink.name)}</span>}</div>
          <LiveMap query={term} matches={matches} current={mapFocus ?? folderLink?.path} onOpen={openNote} />
        </section>}
      </main>
    </div>
  </Page>
  {menu && <TreeMenu request={menu} options={options(menu)} close={() => setMenu(null)} />}
  {action && <MemoryAction key={action.kind} action={action} nodes={nodes} close={() => setAction(null)} create={create} remove={remove} relocate={relocate} />}
  {history && <NoteHistory node={history} nodes={nodes} close={() => setHistory(null)} restored={() => { void note.mutate().then(() => setVersion((number) => number + 1)); refresh(); }} />}
  </>;
}

