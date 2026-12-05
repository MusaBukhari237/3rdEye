import type { Todo, TodoStage } from "@thirdeye/contract";
import { byUrgency, WHEN_LABELS, whenGroup, type WhenGroup } from "@/lib/stats";
import { compareTodos, PRIORITY_LABELS, projectsOf } from "@/lib/todos";
import { addDays, atTime, dayKey, END_OF_DAY, wallTime } from "@/lib/time";

export const GROUPS = { none: "None", due: "Due date", priority: "Priority", project: "Project", status: "Status", source: "Source" } as const;
export const SORTS = { smart: "Smart", due: "Due date", priority: "Priority", newest: "Newest", name: "Name" } as const;
export type Group = keyof typeof GROUPS;
export type Sort = keyof typeof SORTS;
export type View = "bento" | "board" | "list";

export interface Organisation {
  group: Group;
  sort: Sort;
  reverse: boolean;
}

export function defaults(view: View): Organisation {
  return { group: view === "board" ? "status" : view === "list" ? "due" : "none", sort: "smart", reverse: false };
}

export function readOrganisation(value: unknown, view: View): Organisation {
  const fallback = defaults(view);
  if (!value || typeof value !== "object") return fallback;
  const candidate = value as Partial<Organisation>;
  return {
    group: candidate.group && Object.hasOwn(GROUPS, candidate.group) ? candidate.group : fallback.group,
    sort: candidate.sort && Object.hasOwn(SORTS, candidate.sort) ? candidate.sort : fallback.sort,
    reverse: candidate.reverse === true,
  };
}

export function orderTodos(todos: Todo[], sort: Sort, reverse: boolean, now: Date, timezone: string) {
  const ascending = reverse ? -1 : 1;
  if (sort === "smart") {
    const ordered = [...byUrgency(todos, now, timezone), ...todos.filter((todo) => todo.status === "done").sort(compareTodos)];
    return reverse ? ordered.reverse() : ordered;
  }
  return [...todos].sort((a, b) => {
    let result: number;
    if (sort === "name") result = a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" });
    else if (sort === "newest") result = b.created_at.localeCompare(a.created_at);
    else if (sort === "priority") result = b.priority - a.priority;
    else {
      if (!!a.due_at !== !!b.due_at) return a.due_at ? -1 : 1;
      result = (a.due_at ?? "").localeCompare(b.due_at ?? "");
    }
    return ascending * result || compareTodos(a, b) || a.id.localeCompare(b.id);
  });
}

type Patch = (todo: Todo) => Partial<Todo>;
export interface TodoGroup {
  id: string;
  label: string;
  color: string;
  todos: Todo[];
  move?: Patch;
}

const STATUS = { todo: ["To do", "amber"], doing: ["Doing", "cyan"], waiting: ["Waiting", "violet"], done: ["Done", "lime"] } as const;
const SOURCES = { me: "You", brain: "Heartbeat", library: "Saved item", hq: "AI chat", job: "Background work" } as const;
const DATE_RULES: Record<WhenGroup, [string, number | null]> = {
  overdue: ["pink", -1], today: ["amber", 0], tomorrow: ["cyan", 1], week: ["violet", 3], later: ["lime", 14], none: ["muted", null],
};

export function groupTodos(todos: Todo[], group: Group, now: Date, timezone: string, projects = projectsOf(todos)): TodoGroup[] {
  const groups = new Map<string, TodoGroup>();
  const add = (id: string, label: string, color: string, move?: Patch) => groups.set(id, { id, label, color: "var(--" + color + ")", todos: [], move });
  let bucket: (todo: Todo) => string;
  switch (group) {
    case "status":
      for (const [id, [label, color]] of Object.entries(STATUS)) add(id, label, color, () => id === "done" ? { status: "done" } : { status: "open", stage: id as TodoStage });
      bucket = (todo) => todo.status === "done" ? "done" : todo.stage ?? "todo";
      break;
    case "due": {
      const today = dayKey(now, timezone);
      for (const [date, [color, offset]] of Object.entries(DATE_RULES)) {
        add(date, WHEN_LABELS[date as WhenGroup], color, (todo) => {
          if (offset === null) return { due_at: null };
          const time = todo.due_at ? wallTime(new Date(todo.due_at), timezone) : END_OF_DAY;
          return { due_at: atTime(addDays(today, offset), time.hour, time.minute, timezone).toISOString() };
        });
      }
      bucket = (todo) => whenGroup(todo, now, timezone);
      break;
    }
    case "project":
      for (const [i, name] of projects.entries()) add(name, name, ["cyan", "amber", "violet", "pink", "lime"][i % 5]!, () => ({ project: name }));
      add("", "No project", "muted", () => ({ project: "" }));
      bucket = (todo) => todo.project ?? "";
      break;
    case "priority":
      for (const priority of [3, 2, 1, 0] as const) add(String(priority), PRIORITY_LABELS[priority], ["muted", "cyan", "amber", "pink"][priority]!, () => ({ priority }));
      bucket = (todo) => String(todo.priority ?? 0);
      break;
    case "source":
      for (const [id, label] of Object.entries(SOURCES)) add(id, label, "cyan", () => ({ source: id as Todo["source"] }));
      bucket = (todo) => Object.hasOwn(SOURCES, todo.source) ? todo.source : "me";
      break;
    case "none":
      return [{ id: "*", label: "All to-dos", color: "var(--muted)", todos }];
  }
  for (const todo of todos) groups.get(bucket(todo))?.todos.push(todo);
  return [...groups.values()];
}

export function todoRange(order: readonly string[], anchor: string | null, next: string): string[] {
  const start = anchor ? order.indexOf(anchor) : -1;
  const end = order.indexOf(next);
  return start < 0 || end < 0 ? [next] : order.slice(Math.min(start, end), Math.max(start, end) + 1);
}

