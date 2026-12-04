"use client";

import type { Todo, TodoStage } from "@thirdeye/contract";
import { useSearchParams } from "next/navigation";
import { type CSSProperties, type DragEvent, type ReactNode, useCallback, useMemo, useState } from "react";
import { BoardIcon, CloseIcon, DotsIcon, GridIcon, ListIcon, PlusIcon, SearchIcon } from "@/components/icons";
import { Menu, MenuItem } from "@/components/Menu";
import { NewTodo } from "@/components/todos/NewTodo";
import { SelectedTodo } from "@/components/todos/SelectedTodo";
import { type PicSize, Steps, Tick, TodoPic, When } from "@/components/todos/TodoPic";
import { Empty, Loading, LoadError, Page, Segmented } from "@/components/ui";
import { errorMessage } from "@/lib/api";
import { coverOf, gistOf } from "@/lib/cover";
import { isPending, useNow, useSettings, useTodoActions, useTodos, useUrlSelection } from "@/lib/hooks";
import { byUrgency, WHEN_LABELS, type WhenGroup, whenGroup } from "@/lib/stats";
import { addDays, atTime, dayKey, END_OF_DAY, wallTime } from "@/lib/time";
import { compareTodos, filterTodos, projectsOf, type StatusFilter } from "@/lib/todos";

type View = "bento" | "board" | "list";
type Group = "stage" | "when" | "project";

const VIEWS: { value: View; label: string; icon: ReactNode }[] = [
  { value: "bento", label: "Bento", icon: <GridIcon width={18} height={18} /> },
  { value: "board", label: "Board", icon: <BoardIcon width={18} height={18} /> },
  { value: "list", label: "List", icon: <ListIcon width={18} height={18} /> },
];

const STAGES: { id: TodoStage | "done"; label: string; color: string }[] = [
  { id: "todo", label: "To do", color: "var(--amber)" },
  { id: "doing", label: "Doing", color: "var(--cyan)" },
  { id: "waiting", label: "Waiting", color: "var(--violet)" },
  { id: "done", label: "Done", color: "var(--lime)" },
];

const WHEN_COLORS: Record<WhenGroup, string> = {
  overdue: "var(--pink)",
  today: "var(--amber)",
  tomorrow: "var(--cyan)",
  week: "var(--violet)",
  later: "var(--lime)",
  none: "var(--muted)",
};

interface RowActions {
  timezone: string;
  now: Date;
  onOpen: (id: string) => void;
  onToggle: (todo: Todo) => void;
}

/* ---------- Bento ---------- */

/** Importance decides the size: the first is huge, urgent ones are tall or wide, the rest are small. */
function sizeOf(todo: Todo, index: number, now: Date, tz: string): PicSize {
  if (todo.status === "done") return "small";
  if (index === 0) return "big";
  const group = whenGroup(todo, now, tz);
  const urgent = group === "overdue" || group === "today";
  if (todo.priority === 3 || (urgent && todo.priority === 2)) return "tall";
  if (todo.stage === "doing" || urgent || todo.priority === 2) return "wide";
  return "small";
}

function Bento({ todos, ...props }: RowActions & { todos: Todo[] }) {
  return (
    <ul className="grid auto-rows-[13.5rem] grid-flow-dense grid-cols-1 gap-3 @md:grid-cols-2 @2xl:gap-4 @4xl:grid-cols-3 @6xl:grid-cols-4 @[88rem]:grid-cols-5">
      {todos.map((todo, i) => (
        <TodoPic key={todo.id} todo={todo} index={i} size={sizeOf(todo, i, props.now, props.timezone)} {...props} />
      ))}
    </ul>
  );
}

/* ---------- Board ---------- */

interface Column {
  id: string;
  label: string;
  color: string;
  todos: Todo[];
  /** What moving a card here changes. Null: cards can't be dropped here. */
  patch: ((todo: Todo) => Partial<Todo>) | null;
}

function BoardCard({ todo, columns, at, onMove, timezone, now, onOpen, onToggle }: RowActions & { todo: Todo; columns: Column[]; at: string; onMove: (todo: Todo, column: Column) => void }) {
  const cover = coverOf(todo);
  const gist = gistOf(todo);
  const done = todo.status === "done";
  return (
    <li
      draggable={!isPending(todo)}
      onDragStart={(event) => {
        event.dataTransfer.setData("text/thirdeye-todo", todo.id);
        event.dataTransfer.effectAllowed = "move";
      }}
      className={`tile group relative cursor-grab overflow-visible bg-solid/70! active:cursor-grabbing ${done ? "opacity-70" : ""}`}
    >
      <div className="strip h-24 rounded-t-[1.2rem]" style={{ "--a": cover.tint } as CSSProperties}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={cover.src} alt="" loading="lazy" draggable={false} data-photo={cover.art ? undefined : ""} />
      </div>
      <button type="button" className="absolute inset-0 rounded-[1.2rem]" aria-label={`Open “${todo.title}”`} disabled={isPending(todo)} onClick={() => onOpen(todo.id)} />
      <Tick todo={todo} onToggle={onToggle} onPicture className="absolute! top-0.5 right-0.5" />
      <div className="pointer-events-none relative p-3.5 pr-11">
        <p className={`line-clamp-3 leading-snug font-medium ${done ? "line-through" : ""}`}>{todo.title}</p>
        {gist && !done && <p className="mt-1 line-clamp-2 text-sm leading-snug text-muted">{gist}</p>}
        <p className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted empty:hidden">
          <When todo={todo} timezone={timezone} now={now} />
          <Steps todo={todo} />
        </p>
      </div>
      <div className="absolute right-0.5 bottom-0.5">
        <Menu label={`Move “${todo.title}”`} width="w-48" trigger={<DotsIcon width={20} height={20} />}>
          {(close) =>
            columns
              .filter((column) => column.id !== at && column.patch)
              .map((column) => (
                <MenuItem
                  key={column.id}
                  onClick={() => {
                    close();
                    onMove(todo, column);
                  }}
                >
                  <span className="size-2.5 rounded-full" style={{ background: column.color }} /> {column.label}
                </MenuItem>
              ))
          }
        </Menu>
      </div>
    </li>
  );
}

function Board({ columns, onMove, ...props }: RowActions & { columns: Column[]; onMove: (todo: Todo, column: Column) => void }) {
  const [over, setOver] = useState<string | null>(null);

  const drop = (event: DragEvent, column: Column) => {
    event.preventDefault();
    setOver(null);
    const id = event.dataTransfer.getData("text/thirdeye-todo");
    const from = columns.find((c) => c.todos.some((t) => t.id === id));
    const todo = from?.todos.find((t) => t.id === id);
    if (todo && from !== column) onMove(todo, column);
  };

  return (
    <div className="-mx-3 flex snap-x items-start gap-3 overflow-x-auto px-3 pb-3 md:-mx-5 md:gap-4 md:px-5">
      {columns.map((column, i) => (
        <section
          key={column.id}
          aria-label={column.label}
          onDragOver={(event) => {
            if (!column.patch || !event.dataTransfer.types.includes("text/thirdeye-todo")) return;
            event.preventDefault();
            setOver(column.id);
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null);
          }}
          onDrop={(event) => drop(event, column)}
          className={`card rise w-[82vw] max-w-96 min-w-64 shrink-0 snap-center p-2.5 transition-colors sm:w-72 sm:flex-1 ${over === column.id ? "border-accent! bg-accent-soft!" : ""}`}
          style={{ "--i": i } as CSSProperties}
        >
          <h2 className="flex min-h-11 items-center gap-2.5 px-2.5 font-medium">
            <span className="h-5 w-1.5 rounded-full" style={{ background: column.color }} />
            <span className="min-w-0 truncate">{column.label}</span>
            <span className="num ml-auto text-sm text-muted">{column.todos.length}</span>
          </h2>
          <ul className="space-y-2.5">
            {column.todos.map((todo) => (
              <BoardCard key={todo.id} todo={todo} columns={columns} at={column.id} onMove={onMove} {...props} />
            ))}
          </ul>
          {column.todos.length === 0 && (
            <p className="grid min-h-24 place-items-center rounded-[1.2rem] border border-dashed border-line text-sm text-muted">
              {column.patch ? "Drop one here" : "Empty"}
            </p>
          )}
        </section>
      ))}
    </div>
  );
}

/* ---------- List ---------- */

function Rows({ columns, ...props }: RowActions & { columns: Column[] }) {
  const { timezone, now, onOpen, onToggle } = props;
  return (
    <div className="gap-4 @6xl:columns-2">
      {columns
        .filter((column) => column.todos.length > 0)
        .map((column, i) => (
          <section key={column.id} className="card rise mb-3 break-inside-avoid p-2.5 @6xl:mb-4" style={{ "--i": i } as CSSProperties}>
            <h2 className="flex min-h-11 items-center gap-2.5 px-2.5 text-lg font-medium">
              <span className="h-5 w-1.5 rounded-full" style={{ background: column.color }} />
              {column.label}
              <span className="num ml-auto text-sm text-muted">{column.todos.length}</span>
            </h2>
            <ul>
              {column.todos.map((todo) => {
                const done = todo.status === "done";
                const gist = gistOf(todo);
                return (
                  <li key={todo.id} className="flex items-center gap-1 rounded-2xl pr-3 transition-colors hover:bg-surface-2">
                    <Tick todo={todo} onToggle={onToggle} />
                    <button type="button" disabled={isPending(todo)} onClick={() => onOpen(todo.id)} className="flex min-w-0 flex-1 items-center gap-3.5 py-2 text-left">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={coverOf(todo).src} alt="" loading="lazy" className={`size-13 shrink-0 rounded-2xl object-cover ${done ? "opacity-60 saturate-50" : ""}`} />
                      <span className="min-w-0 flex-1">
                        <span className={`line-clamp-2 leading-snug ${done ? "text-muted line-through" : "font-medium"}`}>{todo.title}</span>
                        {gist && !done && <span className="line-clamp-1 text-sm text-muted">{gist}</span>}
                        <span className="mt-0.5 flex flex-wrap items-center gap-x-2.5 text-xs text-muted">
                          <When todo={todo} timezone={timezone} now={now} />
                          {todo.project && <span className="max-w-40 truncate">{todo.project}</span>}
                          <Steps todo={todo} />
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
    </div>
  );
}

/* ---------- Page ---------- */

const isView = (value: string | null): value is View => VIEWS.some((v) => v.value === value);
const isGroup = (value: string | null): value is Group => value === "stage" || value === "when" || value === "project";
const remembered = () => {
  try {
    return localStorage.getItem("thirdeye-todo-view");
  } catch {
    return null;
  }
};

export function TodosView() {
  const { data, error, isValidating, mutate } = useTodos();
  const { timezone } = useSettings();
  const { update, toggle } = useTodoActions();
  const params = useSearchParams();
  const { selected, open, close } = useUrlSelection("id");
  const now = useNow();

  const [view, setView] = useState<View>(() => {
    const asked = params.get("view");
    const last = typeof window === "undefined" ? null : remembered();
    return isView(asked) ? asked : isView(last) ? last : "bento";
  });
  const [group, setGroup] = useState<Group>(() => {
    const asked = params.get("group");
    return isGroup(asked) ? asked : "stage";
  });
  const [status, setStatus] = useState<StatusFilter>("open");
  const [project, setProject] = useState<string | null>(() => params.get("project"));
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);

  const pick = (next: View) => {
    setView(next);
    try {
      localStorage.setItem("thirdeye-todo-view", next);
    } catch {
      // private window
    }
  };

  const today = dayKey(now, timezone);
  const all = useMemo(() => data ?? [], [data]);
  const projects = useMemo(() => projectsOf(all), [all]);

  // A board by stage always shows its Done column, whatever the filter says.
  const wanted: StatusFilter = view === "board" && group === "stage" ? "all" : status;
  const found = useMemo(() => {
    const list = filterTodos(all, { status: wanted, q, project });
    // A routine that comes back tomorrow is not something to do now.
    return list.filter((t) => !(t.repeat && t.status === "open" && t.due_at && dayKey(new Date(t.due_at), timezone) > today));
  }, [all, wanted, q, project, timezone, today]);

  const ordered = useMemo(
    () => [...byUrgency(found, now, timezone), ...found.filter((t) => t.status === "done").sort(compareTodos)],
    [found, now, timezone],
  );

  const moveDay = useCallback(
    (offset: number) => (todo: Todo) => {
      const w = todo.due_at ? wallTime(new Date(todo.due_at), timezone) : END_OF_DAY;
      return { due_at: atTime(addDays(today, offset), w.hour, w.minute, timezone).toISOString() };
    },
    [timezone, today],
  );

  const columns = useMemo<Column[]>(() => {
    const open = ordered.filter((t) => t.status === "open");
    const done = ordered.filter((t) => t.status === "done").slice(0, 25);
    const finished: Column = { id: "done", label: "Done", color: "var(--lime)", todos: done, patch: () => ({ status: "done" }) };
    const by: Group = view === "list" && group === "stage" ? "when" : group;

    if (by === "stage") {
      return STAGES.map((stage) =>
        stage.id === "done"
          ? finished
          : {
              ...stage,
              todos: open.filter((t) => (t.stage ?? "todo") === stage.id),
              patch: (t) => ({ stage: stage.id as TodoStage, ...(t.status === "done" ? { status: "open" as const } : {}) }),
            },
      );
    }
    const tail = done.length ? [{ ...finished, patch: null }] : [];
    if (by === "project") {
      return [
        ...projectsOf(found).map((name, i) => ({
          id: `p:${name}`,
          label: name,
          color: ["var(--cyan)", "var(--amber)", "var(--violet)", "var(--pink)", "var(--lime)"][i % 5]!,
          todos: open.filter((t) => t.project === name),
          patch: () => ({ project: name }),
        })),
        { id: "p:", label: "No project", color: "var(--muted)", todos: open.filter((t) => !t.project), patch: () => ({ project: "" }) },
        ...tail,
      ];
    }
    const patches: Record<WhenGroup, Column["patch"]> = {
      overdue: null,
      today: moveDay(0),
      tomorrow: moveDay(1),
      week: moveDay(3),
      later: moveDay(14),
      none: () => ({ due_at: null }),
    };
    return [
      ...(Object.keys(WHEN_LABELS) as WhenGroup[])
        .map((id) => ({ id, label: WHEN_LABELS[id], color: WHEN_COLORS[id], patch: patches[id], todos: open.filter((t) => whenGroup(t, now, timezone) === id) }))
        .filter((column) => column.todos.length > 0 || column.patch),
      ...tail,
    ];
  }, [ordered, found, group, view, moveDay, now, timezone]);

  const move = (todo: Todo, column: Column) => {
    const patch = column.patch?.(todo);
    if (!patch) return;
    // Through toggle, so finishing by drag also offers Undo.
    if (patch.status === "done") void toggle(todo);
    else void update(todo.id, patch);
  };

  const openCount = all.filter((t) => t.status === "open").length;
  const filtered = !!q || project !== null;
  const rows: RowActions = { timezone, now, onOpen: open, onToggle: toggle };

  return (
    <Page title="To-dos" aside={data ? `${openCount} open` : null}>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <label className="card flex min-h-13 min-w-0 flex-1 items-center gap-2 rounded-full! pr-1.5 pl-4 sm:w-72 sm:flex-none">
          <SearchIcon width={19} height={19} className="shrink-0 text-muted" />
          <span className="sr-only">Search to-dos</span>
          <input
            className="min-h-11 min-w-0 flex-1 bg-transparent outline-none"
            placeholder="Find a to-do"
            value={q}
            onChange={(event) => setQ(event.target.value)}
          />
          {q && (
            <button type="button" className="icon-btn size-10" aria-label="Clear search" onClick={() => setQ("")}>
              <CloseIcon width={17} height={17} />
            </button>
          )}
        </label>

        <button type="button" aria-label="New to-do" className="btn btn-primary min-h-13 max-sm:w-13 max-sm:px-0 sm:order-last sm:ml-auto sm:px-6" onClick={() => setAdding(true)}>
          <PlusIcon width={19} height={19} /> <span className="max-sm:hidden">New to-do</span>
        </button>

        {/* One sideways-scrolling row on phones. */}
        <div className="no-bar -mx-3 flex w-[calc(100%+1.5rem)] items-center gap-2 overflow-x-auto px-3 sm:contents">
        <div className="card shrink-0 rounded-full! p-1">
          <Segmented label="View" value={view} options={VIEWS} onChange={pick} />
        </div>

        <div className="card flex shrink-0 items-center gap-1 rounded-full! p-1 text-sm">
          {view !== "bento" && (
            <select
              aria-label="Group by"
              className="min-h-11 rounded-full bg-transparent px-3 text-sm! hover:bg-surface-2"
              value={view === "list" && group === "stage" ? "when" : group}
              onChange={(event) => setGroup(event.target.value as Group)}
            >
              {view === "board" && <option value="stage">By stage</option>}
              <option value="when">By day</option>
              <option value="project">By project</option>
            </select>
          )}
          <select
            aria-label="Project"
            className="min-h-11 max-w-44 rounded-full bg-transparent px-3 text-sm! hover:bg-surface-2"
            value={project ?? "*"}
            onChange={(event) => setProject(event.target.value === "*" ? null : event.target.value)}
          >
            <option value="*">All projects</option>
            {projects.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
            <option value="">No project</option>
          </select>
          {!(view === "board" && group === "stage") && (
            <select
              aria-label="Status"
              className="min-h-11 rounded-full bg-transparent px-3 text-sm! hover:bg-surface-2"
              value={status}
              onChange={(event) => setStatus(event.target.value as StatusFilter)}
            >
              <option value="open">Open</option>
              <option value="done">Done</option>
              <option value="all">Open and done</option>
            </select>
          )}
        </div>
        </div>
      </div>

      {error && <LoadError message={errorMessage(error)} onRetry={() => void mutate()} />}
      {!data && !error && <Loading rows={5} />}

      {data && (
        <div className="@container">
          {ordered.length === 0 && !(view === "board" && !filtered) ? (
            <Empty>
              {filtered ? "Nothing matches." : status === "done" ? "Nothing finished yet." : "Nothing to do. Add one with the button above, or just tell the agent."}
            </Empty>
          ) : view === "bento" ? (
            <Bento todos={ordered} {...rows} />
          ) : view === "board" ? (
            <Board columns={columns} onMove={move} {...rows} />
          ) : (
            <Rows columns={columns} {...rows} />
          )}
        </div>
      )}

      {adding && (
        <NewTodo
          project={project ?? ""}
          onClose={(id) => {
            setAdding(false);
            if (id) open(id);
          }}
        />
      )}
      <SelectedTodo id={selected} todos={data} validating={isValidating} onClose={close} />
    </Page>
  );
}
