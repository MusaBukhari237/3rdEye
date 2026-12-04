// Pure to-do logic: filtering, ordering, grouping and optimistic changes.
import type { Today, Todo } from "@thirdeye/contract";

export type StatusFilter = "open" | "done" | "all";

export interface TodoFilter {
  status: StatusFilter;
  q: string;
  /** null means every project; "" means to-dos without a project. */
  project: string | null;
}

export const PRIORITY_LABELS = ["None", "Low", "Medium", "High"] as const;

export function projectsOf(todos: Todo[]): string[] {
  return [...new Set(todos.map((t) => t.project).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

const time = (value: string | null) => (value ? new Date(value).getTime() : Number.MAX_SAFE_INTEGER);

/** Open first (soonest due, then priority, then newest); done by most recently finished. */
export function compareTodos(a: Todo, b: Todo): number {
  if (a.status !== b.status) return a.status === "open" ? -1 : 1;
  if (a.status === "done") return (b.done_at ?? "").localeCompare(a.done_at ?? "");
  return time(a.due_at) - time(b.due_at) || b.priority - a.priority || b.created_at.localeCompare(a.created_at);
}

export function filterTodos(todos: Todo[], { status, q, project }: TodoFilter): Todo[] {
  const needle = q.trim().toLowerCase();
  return todos
    .filter(
      (t) =>
        (status === "all" || t.status === status) &&
        (project === null || t.project === project) &&
        (!needle || [t.title, t.gist, t.description, t.project].some((part) => part?.toLowerCase().includes(needle))),
    )
    .sort(compareTodos);
}

/** Groups keep the order of the list; to-dos without a project come last. */
export function groupByProject(todos: Todo[]): { project: string; todos: Todo[] }[] {
  const groups = new Map<string, Todo[]>();
  for (const t of todos) {
    const group = groups.get(t.project);
    if (group) group.push(t);
    else groups.set(t.project, [t]);
  }
  return [...groups]
    .sort(([a], [b]) => Number(!a) - Number(!b) || a.localeCompare(b))
    .map(([project, items]) => ({ project, todos: items }));
}

export function applyPatch(todo: Todo, patch: Partial<Todo>, now: string = new Date().toISOString()): Todo {
  const next: Todo = { ...todo, ...patch, updated_at: now };
  if (patch.status === "done" && todo.status !== "done") next.done_at = now;
  if (patch.status === "open") next.done_at = null;
  return next;
}

/** Applies a change to the Today view; null deletes. Done items leave every list. */
export function patchToday(today: Today, id: string, patch: Partial<Todo> | null): Today {
  const change = (list: Todo[]) =>
    patch === null || patch.status === "done"
      ? list.filter((t) => t.id !== id)
      : list.map((t) => (t.id === id ? applyPatch(t, patch) : t));
  return {
    ...today,
    overdue: change(today.overdue),
    today: change(today.today),
    upcoming_reminders: change(today.upcoming_reminders),
  };
}
