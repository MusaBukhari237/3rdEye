// Numbers and groups shown on Today and the board. All pure.
import type { Todo } from "@thirdeye/contract";
import { addDays, dayKey } from "./time";

const keyOf = (iso: string | null, tz: string) => (iso ? dayKey(new Date(iso), tz) : null);

/** Open to-dos with the first thing to look at on top. */
export function byUrgency(todos: Todo[], now: Date, tz: string): Todo[] {
  const today = dayKey(now, tz);
  const score = (t: Todo) => {
    const due = keyOf(t.due_at, tz);
    return (
      (t.stage === "doing" ? 50 : 0) +
      (t.stage === "waiting" ? -60 : 0) +
      (due && due < today ? 45 : due === today ? 30 : due === addDays(today, 1) ? 8 : 0) +
      t.priority * 12 -
      (t.repeat ? 25 : 0)
    );
  };
  return todos
    .filter((t) => t.status === "open" && !(t.repeat && (keyOf(t.due_at, tz) ?? "") > today))
    .map((t) => [score(t), t] as const)
    .sort(([a, x], [b, y]) => b - a || (x.due_at ?? "9").localeCompare(y.due_at ?? "9") || y.created_at.localeCompare(x.created_at))
    .map(([, t]) => t);
}

export interface DayStat {
  key: string;
  label: string;
  done: number;
  today: boolean;
}

/** The last seven days, oldest first. */
export function weekDone(todos: Todo[], now: Date, tz: string): DayStat[] {
  const today = dayKey(now, tz);
  const counts = new Map<string, number>();
  for (const t of todos) {
    const key = t.status === "done" ? keyOf(t.done_at, tz) : null;
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Array.from({ length: 7 }, (_, i) => {
    const key = addDays(today, i - 6);
    return {
      key,
      label: new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" }).format(new Date(`${key}T00:00:00Z`)),
      done: counts.get(key) ?? 0,
      today: key === today,
    };
  });
}

export interface DayProgress {
  done: number;
  doing: number;
  left: number;
  total: number;
  percent: number;
}

/** Today's load: finished today, plus what is open and due by the end of today or being worked on. */
export function dayProgress(todos: Todo[], now: Date, tz: string): DayProgress {
  const today = dayKey(now, tz);
  const done = todos.filter((t) => t.status === "done" && keyOf(t.done_at, tz) === today).length;
  const open = todos.filter((t) => t.status === "open" && (t.stage === "doing" || (keyOf(t.due_at, tz) ?? "9") <= today));
  const doing = open.filter((t) => t.stage === "doing").length;
  const total = done + open.length;
  return { done, doing, left: open.length - doing, total, percent: total ? Math.round((done / total) * 100) : 0 };
}

export interface Routine {
  /** The row to tick: today's open one, or the one finished today. */
  todo: Todo;
  doneToday: boolean;
  /** Last seven days, oldest first. */
  week: boolean[];
  streak: number;
}

export function routines(todos: Todo[], now: Date, tz: string): Routine[] {
  const today = dayKey(now, tz);
  const series = new Map<string, Todo[]>();
  for (const t of todos) {
    if (!t.repeat) continue;
    const id = t.series_id ?? t.id;
    series.set(id, [...(series.get(id) ?? []), t]);
  }
  const result: Routine[] = [];
  for (const list of series.values()) {
    const days = new Set(list.filter((t) => t.status === "done").map((t) => keyOf(t.done_at, tz)));
    const open = list.find((t) => t.status === "open");
    const finished = list.find((t) => t.status === "done" && keyOf(t.done_at, tz) === today);
    const dueNow = open && (keyOf(open.due_at, tz) ?? today) <= today;
    const todo = finished ?? (dueNow ? open : undefined);
    // Ended series, and ones whose next turn is another day, have nothing to tick today.
    if (!todo || (!open && !finished)) continue;
    let streak = days.has(today) ? 1 : 0;
    for (let i = 1; days.has(addDays(today, -i)); i++) streak++;
    result.push({ todo, doneToday: !!finished, week: Array.from({ length: 7 }, (_, i) => days.has(addDays(today, i - 6))), streak });
  }
  return result.sort((a, b) => (a.todo.due_at ?? "").localeCompare(b.todo.due_at ?? "") || a.todo.title.localeCompare(b.todo.title));
}

export function byProject(todos: Todo[]): { project: string; open: number; done: number }[] {
  const map = new Map<string, { open: number; done: number }>();
  for (const t of todos) {
    if (!t.project) continue;
    const entry = map.get(t.project) ?? { open: 0, done: 0 };
    entry[t.status]++;
    map.set(t.project, entry);
  }
  return [...map]
    .map(([project, n]) => ({ project, ...n }))
    .filter((p) => p.open > 0)
    .sort((a, b) => b.open - a.open || a.project.localeCompare(b.project));
}

export type WhenGroup = "overdue" | "today" | "tomorrow" | "week" | "later" | "none";

export const WHEN_LABELS: Record<WhenGroup, string> = {
  overdue: "Overdue",
  today: "Today",
  tomorrow: "Tomorrow",
  week: "Next 7 days",
  later: "Later",
  none: "No date",
};

export function whenGroup(todo: Todo, now: Date, tz: string): WhenGroup {
  const due = keyOf(todo.due_at, tz);
  if (!due) return "none";
  const today = dayKey(now, tz);
  if (due < today) return "overdue";
  if (due === today) return "today";
  if (due === addDays(today, 1)) return "tomorrow";
  return due <= addDays(today, 7) ? "week" : "later";
}
