"use client";

import type { Todo } from "@thirdeye/contract";
import type { ChatContext } from "@thirdeye/contract/chat";
import { useSearchParams } from "next/navigation";
import { type DragEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { BoardIcon, ChevronIcon, CloseIcon, GridIcon, ListIcon, PlusIcon, SearchIcon } from "@/components/icons";
import { Sheet } from "@/components/Sheet";
import { Arrange } from "@/components/todos/Arrange";
import { NewTodo } from "@/components/todos/NewTodo";
import { SelectedTodo } from "@/components/todos/SelectedTodo";
import { TODO_DRAG, TodoTile } from "@/components/todos/TodoTile";
import { defaults, GROUPS, groupTodos, orderTodos, readOrganisation, todoRange, type Group, type Organisation, type TodoGroup, type View } from "@/components/todos/organise";
import { Empty, Loading, LoadError, Page, Segmented } from "@/components/ui";
import { useToast } from "@/components/Toast";
import { errorMessage } from "@/lib/api";
import { useVisible } from "@/lib/chat";
import { isPending, useNow, useSettings, useTodoActions, useTodos, useUrlSelection } from "@/lib/hooks";
import { useCommand } from "@/lib/shortcuts";
import { dayKey } from "@/lib/time";
import { filterTodos, projectsOf, type StatusFilter } from "@/lib/todos";

const VIEWS: { value: View; label: string; icon: ReactNode }[] = [
  { value: "bento", label: "Bento", icon: <GridIcon width={18} height={18} /> },
  { value: "board", label: "Board", icon: <BoardIcon width={18} height={18} /> },
  { value: "list", label: "List", icon: <ListIcon width={18} height={18} /> },
];
const VIEW_KEY = "thirdeye-todo-view";
const ORDER_KEY = "thirdeye-todo-order";
const isView = (value: string | null): value is View => VIEWS.some((item) => item.value === value);
const EMPTY: NonNullable<ChatContext["visible"]> = [];

export function TodosView() {
  const { data, error, isValidating, mutate } = useTodos();
  const { timezone } = useSettings();
  const { update, toggle, remove } = useTodoActions();
  const { selected, open, close } = useUrlSelection("id");
  const toast = useToast();
  const params = useSearchParams();
  const now = useNow();
  const askedView = params.get("view");
  const askedGroup = params.get("group");
  const [view, setView] = useState<View>(isView(askedView) ? askedView : "bento");
  const [arrangements, setArrangements] = useState<Partial<Record<View, Organisation>>>({});
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [status, setStatus] = useState<StatusFilter>(() => (params.get("show") === "done" ? "done" : "open"));
  const [project, setProject] = useState<string | null>(() => params.get("project"));
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const [over, setOver] = useState<string | null>(null);
  const [batch, setBatch] = useState<"done" | "open" | "delete" | null>(null);
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState<NonNullable<ChatContext["visible"]>>(EMPTY);
  const panel = useRef<HTMLDivElement>(null);
  const anchor = useRef<string | null>(null);
  const options = arrangements[view] ?? defaults(view);
  const { group, sort, reverse } = options;
  const today = dayKey(now, timezone);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(VIEW_KEY);
      const initial = isView(askedView) ? askedView : isView(saved) ? saved : "bento";
      const next = (JSON.parse(localStorage.getItem(ORDER_KEY) || "{}") ?? {}) as Partial<Record<View, Organisation>>;
      const savedOrders = Object.fromEntries(VIEWS.map(({ value }) => [value, readOrganisation(next[value], value)])) as Record<View, Organisation>;
      const legacy = askedGroup === "stage" ? "status" : askedGroup === "when" || askedGroup === "date" ? "due" : askedGroup;
      if (legacy && Object.hasOwn(GROUPS, legacy)) savedOrders[initial].group = legacy as Group;
      setView(initial);
      setArrangements(savedOrders);
    } catch { /* private browser */ }
  }, [askedView, askedGroup]);

  function arrange(next: Organisation) {
    const all = { ...arrangements, [view]: next };
    setArrangements(all);
    try { localStorage.setItem(ORDER_KEY, JSON.stringify(all)); } catch { /* private browser */ }
  }
  function pick(next: View) {
    setView(next);
    try { localStorage.setItem(VIEW_KEY, next); } catch { /* private browser */ }
  }

  const all = useMemo(() => data ?? [], [data]);
  const projects = useMemo(() => projectsOf(all), [all]);
  const index = useMemo(() => new Map(all.map((item) => [item.id, item])), [all]);
  const statusBoard = view === "board" && group === "status";
  const found = useMemo(() => filterTodos(all, { status: statusBoard ? "all" : status, q: query, project }).filter(
    (todo) => !(todo.repeat && todo.status === "open" && todo.due_at && dayKey(new Date(todo.due_at), timezone) > today),
  ), [all, statusBoard, status, query, project, timezone, today]);
  const ordered = useMemo(() => orderTodos(found, sort, reverse, now, timezone), [found, sort, reverse, now, timezone]);
  const groups = useMemo(() => groupTodos(ordered, group, now, timezone, projects), [ordered, group, now, timezone, projects]);
  const rendered = useMemo(() => view === "board" ? groups : groups.filter((item) => item.todos.length), [groups, view]);
  const board = view === "board";
  const selecting = selectMode || selection.size > 0;
  const foldKey = (id: string) => view + ":" + group + ":" + id;
  const displayed = useMemo(() => rendered.filter((item) => !folded.has(view + ":" + group + ":" + item.id)).flatMap((item) => item.todos.filter((todo) => !isPending(todo)).map((todo) => todo.id)), [rendered, folded, view, group]);
  useVisible("todos", "To-dos, " + view + " view" + (group === "none" ? "" : ", grouped by " + GROUPS[group].toLowerCase()), visible);

  useEffect(() => {
    const root = panel.current;
    if (!root) return;
    const targets = [...root.querySelectorAll<HTMLElement>("[data-todo-id]")];
    const intersecting = new Set<HTMLElement>();
    const observer = new IntersectionObserver((entries) => {
      for (const item of entries) {
        const node = item.target as HTMLElement;
        if (item.isIntersecting) intersecting.add(node); else intersecting.delete(node);
      }
      const actual = [...intersecting].map((item) => ({ id: item.dataset.todoId!, box: item.getBoundingClientRect() }))
        .sort((a, b) => a.box.top - b.box.top || a.box.left - b.box.left)
        .slice(0, 40).flatMap(({ id }) => { const todo = index.get(id); return todo ? [{ kind: "todo" as const, id, title: todo.title }] : []; });
      setVisible(actual);
    }, { root });
    if (!targets.length) setVisible(EMPTY);
    targets.forEach((target) => observer.observe(target));
    return () => observer.disconnect();
  }, [displayed, index, view]);

  function act(todo: Todo, select: boolean, range: boolean) {
    if (isPending(todo)) return;
    if (!select) { open(todo.id); return; }
    const from = anchor.current;
    if (!range) anchor.current = todo.id;
    setSelectMode(true);
    setSelection((previous) => {
      const next = new Set(previous);
      if (range) for (const id of todoRange(displayed, from, todo.id)) next.add(id);
      else if (next.has(todo.id)) next.delete(todo.id);
      else next.add(todo.id);
      return next;
    });
  }

  function clear() {
    setSelection(new Set());
    setSelectMode(false);
    anchor.current = null;
  }

  function selectAll() {
    setSelectMode(true);
    setSelection(new Set(displayed));
  }

  useCommand({ id: "todos.new", title: "New to-do", keys: "Ctrl+Shift+T", run: () => setAdding(true) });
  useCommand({ id: "todos.select-all", title: "Select all to-dos", keys: "Ctrl+A", run: selectAll });
  useCommand({ id: "todos.clear-selection", title: "Clear to-do selection", keys: "Escape", run: clear });

  function move(todo: Todo, destination: TodoGroup) {
    const patch = destination.move?.(todo);
    if (!patch || isPending(todo)) return;
    if (patch.status === "done") { if (todo.status !== "done") void toggle(todo); }
    else void update(todo.id, patch);
  }

  function drop(event: DragEvent, destination: TodoGroup) {
    if (!event.dataTransfer.types.includes(TODO_DRAG)) return;
    event.preventDefault();
    setOver(null);
    const id = event.dataTransfer.getData(TODO_DRAG);
    const todo = index.get(id);
    if (todo && !destination.todos.some((item) => item.id === id)) move(todo, destination);
  }

  const selectedCount = [...selection].filter((id) => index.has(id)).length;
  async function runBatch(operation: "done" | "open" | "delete") {
    if (busy) return;
    setBusy(true);
    const failed = new Set<string>();
    let changed = 0;
    for (const id of selection) {
      const todo = index.get(id);
      if (!todo || isPending(todo)) continue;
      if (operation !== "delete" && todo.status === operation) continue;
      const result = operation === "delete" ? await remove(id) : await update(id, { status: operation });
      if (result === null) failed.add(id); else changed++;
    }
    setBatch(null);
    setBusy(false);
    setSelection(failed);
    if (!failed.size) clear();
    if (changed) toast({ message: changed + (changed === 1 ? " to-do updated." : " to-dos updated.") });
  }

  return <Page fill="pills" title="To-dos" aside={data ? all.filter((item) => item.status === "open").length + " open" : undefined}>
    <div className="mb-2 flex shrink-0 flex-wrap items-center gap-2">
      <label className="card flex h-11 min-w-32 flex-1 items-center gap-2 rounded-full! px-3 md:max-w-64">
        <SearchIcon width={18} height={18} className="shrink-0 text-muted" />
        <input aria-label="Search to-dos" className="min-h-11 min-w-0 flex-1 bg-transparent outline-none" placeholder="Find a to-do" value={query} onChange={(event) => setQuery(event.target.value)} />
        {query && <button type="button" className="icon-btn w-9" aria-label="Clear search" onClick={() => setQuery("")}><CloseIcon width={16} height={16} /></button>}
      </label>
      <button className="btn btn-primary ml-auto md:order-last" type="button" onClick={() => setAdding(true)}><PlusIcon width={18} height={18} /> New to-do</button>
      <div className="flex w-full shrink-0 flex-wrap items-center gap-2 md:w-auto md:flex-1">
        <div className="card shrink-0 rounded-full! p-0.5"><Segmented label="To-do view" value={view} options={VIEWS} onChange={pick} /></div>
        <div className="contents max-md:hidden">
          <Arrange
            options={options} onArrange={arrange} projects={projects} project={project} onProject={setProject}
            status={statusBoard ? null : status} onStatus={setStatus} />
          {!selecting && <button className="btn card shrink-0" type="button" onClick={() => setSelectMode(true)}>Select</button>}
        </div>
        <div className="ml-auto md:hidden">
          <Arrange
            options={options} onArrange={arrange} projects={projects} project={project} onProject={setProject}
            status={statusBoard ? null : status} onStatus={setStatus} onSelect={() => setSelectMode(true)} />
        </div>
      </div>
    </div>
    {selecting && <div className="card mb-2 flex shrink-0 flex-wrap items-center gap-1 rounded-2xl! p-1.5">
      <span className="min-w-18 px-2 text-sm" role="status">{selectedCount} selected</span>
      <button className="btn" type="button" disabled={busy || !displayed.length} onClick={selectAll}>Select all</button>
      <button className="btn" type="button" disabled={busy || !selectedCount} onClick={() => void runBatch("done")}>Mark done</button>
      <button className="btn" type="button" disabled={busy || !selectedCount} onClick={() => void runBatch("open")}>Reopen</button>
      <button className="btn btn-danger" type="button" disabled={busy || !selectedCount} onClick={() => setBatch("delete")}>Delete</button>
      <button className="icon-btn ml-auto" type="button" disabled={busy} aria-label="Clear selection" onClick={clear}><CloseIcon width={17} height={17} /></button>
    </div>}
    <div ref={panel} className="@container min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain">
      {error && <LoadError message={errorMessage(error)} onRetry={() => void mutate()} />}
      {!data && !error && <Loading rows={4} />}
      {data && !ordered.length && (!board || group === "none") && <Empty>{query || project !== null ? "No matching to-dos." : status === "done" ? "Nothing finished yet." : "Nothing to do. Add a to-do to get started."}</Empty>}
      {data && (ordered.length > 0 || board && group !== "none") && <div className={board ? "flex h-full min-w-full snap-x items-start gap-3 overflow-x-auto pb-2" : "space-y-3 pb-2"}>
        {rendered.map((column) => {
          const key = foldKey(column.id);
          const hidden = folded.has(key);
          return <section key={column.id} aria-label={column.label}
            className={board ? "card flex max-h-full w-[78vw] max-w-110 min-w-64 shrink-0 grow snap-start flex-col p-2 md:w-64 " + (over === column.id ? "border-accent! bg-accent-soft!" : "") : view === "list" || group !== "none" ? "card p-2" : undefined}
            onDragOver={board ? (event) => {
              if (!column.move || !event.dataTransfer.types.includes(TODO_DRAG)) return;
              event.preventDefault(); event.dataTransfer.dropEffect = "move"; setOver(column.id);
            } : undefined}
            onDragLeave={board ? (event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null); } : undefined}
            onDrop={board ? (event) => drop(event, column) : undefined}>
            {(group !== "none" || board) && <h2 className="shrink-0"><button type="button" aria-expanded={!hidden} className="flex min-h-11 w-full items-center gap-2 rounded-xl px-2 text-left hover:bg-surface-2" onClick={() => setFolded((previous) => {
              const next = new Set(previous); if (next.has(key)) next.delete(key); else next.add(key); return next;
            })}>
              <ChevronIcon width={14} height={14} className={hidden ? "" : "rotate-90"} />
              <span aria-hidden className="size-2 rounded-full" style={{ background: column.color }} />
              <span className="min-w-0 flex-1 truncate font-medium">{column.label}</span><span className="chip">{column.todos.length}</span>
            </button></h2>}
            {!hidden && <ul className={board ? "min-h-0 space-y-2 overflow-y-auto overscroll-contain p-0.5" : view === "bento" ? "grid auto-rows-[13rem] grid-flow-dense grid-cols-1 gap-2 @md:grid-cols-2 @4xl:grid-cols-3 @6xl:grid-cols-4" : "divide-y divide-line"}>
              {column.todos.map((todo, i) => <TodoTile key={todo.id} todo={todo} timezone={timezone} now={now} view={view} first={i === 0} groups={groups} at={column.id}
                checked={selection.has(todo.id)} selecting={selecting} onAct={act} onToggle={toggle} onMove={move} />)}
              {!column.todos.length && board && <li className="grid min-h-24 place-items-center rounded-xl border border-dashed border-line text-sm text-muted">{column.move ? "Drop a to-do here" : "Empty"}</li>}
            </ul>}
          </section>;
        })}
      </div>}
    </div>
    {batch === "delete" && <Sheet label="Delete to-dos" onClose={() => { if (!busy) setBatch(null); }} width="26rem"><p className="mb-4">Delete {selectedCount} selected {selectedCount === 1 ? "to-do" : "to-dos"}?</p><button className="btn btn-danger-solid w-full" type="button" disabled={busy} onClick={() => void runBatch("delete")}>{busy ? "Deleting…" : "Delete selected"}</button></Sheet>}
    {adding && <NewTodo project={project ?? ""} onClose={(id) => { setAdding(false); if (id) open(id); }} />}
    <SelectedTodo id={selected} todos={data} validating={isValidating} onClose={close} />
  </Page>;
}

