import type { Today, Todo, TodoInput, TodoStatus } from "@thirdeye/contract";
import { ulid } from "ulid";
import type { Db } from "../db/index.js";
import { badRequest, notFound } from "../errors.js";
import { todoLink } from "../web/covers.js";
import { localDayBounds, parseDateInput } from "../time.js";
import { missedDay, onDay, repeatDay } from "./repeats.js";
import { likePattern } from "./sql.js";

export type TodoCreate = Omit<TodoInput, "priority"> & { priority?: number };
export type TodoPatch = Partial<TodoCreate> & { status?: TodoStatus; reminded_at?: string | null };

type TodoRow = Omit<Todo, "steps" | "thumb" | "origin"> & { steps: string; thumb: string | null; origin: string | null; link_cover: string; repeat_parent: string | null; revision: number };

const json = (value: unknown) => (value ? JSON.stringify(value) : null);
const parse = (value: string | null) => (value ? JSON.parse(value) : null);

function asTodo({ steps, thumb, origin, link_cover, repeat_parent: _parent, revision: _revision, ...row }: TodoRow): Todo {
  return { ...row, cover: row.cover.startsWith("/files/") ? row.cover : link_cover || row.cover, steps: JSON.parse(steps), thumb: parse(thumb), origin: parse(origin) };
}

const save = (db: Db, row: TodoRow) => {
  db.prepare(
    `INSERT INTO todos (id, title, gist, description, project, status, stage, cover, link_cover, thumb, origin, steps, repeat,
      series_id, repeat_parent, revision, priority, due_at, remind_at, reminded_at, source, created_at, updated_at, done_at)
    VALUES (@id, @title, @gist, @description, @project, @status, @stage, @cover, @link_cover, @thumb, @origin, @steps, @repeat,
      @series_id, @repeat_parent, @revision, @priority, @due_at, @remind_at, @reminded_at, @source, @created_at, @updated_at, @done_at)
    ON CONFLICT (id) DO UPDATE SET title=@title, gist=@gist, description=@description, project=@project, status=@status,
      stage=@stage, cover=@cover, link_cover=@link_cover, thumb=@thumb, origin=@origin, steps=@steps, repeat=@repeat, series_id=@series_id,
      repeat_parent=@repeat_parent, revision=@revision, priority=@priority, due_at=@due_at, remind_at=@remind_at,
      reminded_at=@reminded_at, source=@source, updated_at=@updated_at, done_at=@done_at`,
  ).run(row);
};

export interface TodoFilter {
  status?: TodoStatus | "all";
  q?: string;
  project?: string;
}

const END_OF_DAY = { hour: 23, minute: 59, second: 59 };
const MORNING = { hour: 9, minute: 0, second: 0 };
const UPCOMING_DAYS = 7;
/** How long /reminders/due keeps showing a reminder after the scheduler has sent it. */
export const REMINDER_VISIBLE_MS = 15 * 60_000;

/** Normalise a date field: undefined = leave alone, null or "" = clear. */
function date(
  field: "due_at" | "remind_at" | "reminded_at",
  value: string | null | undefined,
  timeZone: string,
): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value.trim() === "") return null;
  // A bare due date means "by the end of that day"; a bare reminder date means that morning.
  const parsed = parseDateInput(value, timeZone, field === "due_at" ? END_OF_DAY : MORNING);
  if (!parsed) throw badRequest(`${field} is not a valid ISO 8601 date: ${JSON.stringify(value)}`);
  return parsed;
}

function getRow(db: Db, id: string): TodoRow {
  const row = db.prepare("SELECT * FROM todos WHERE id = ?").get(id) as TodoRow | undefined;
  if (!row) throw notFound("Todo");
  return row;
}

export function getTodo(db: Db, id: string): Todo {
  return asTodo(getRow(db, id));
}

export function listTodos(db: Db, filter: TodoFilter = {}): Todo[] {
  const where: string[] = [];
  const params: unknown[] = [];
  const status = filter.status ?? "open";
  if (status !== "all") {
    where.push("status = ?");
    params.push(status);
  }
  if (filter.q) {
    where.push("(title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR gist LIKE ? ESCAPE '\\')");
    params.push(...Array<string>(3).fill(likePattern(filter.q)));
  }
  if (filter.project !== undefined && filter.project !== "") {
    where.push("project = ?");
    params.push(filter.project);
  }
  // Open first (soonest due, then most important), then done (most recently finished).
  const sql = `SELECT * FROM todos ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY status = 'done',
             CASE WHEN status = 'done' THEN done_at END DESC,
             due_at IS NULL, due_at, priority DESC, created_at DESC, id DESC`;
  return (db.prepare(sql).all(...params) as TodoRow[]).map(asTodo);
}

export function createTodo(db: Db, input: TodoCreate, timeZone: string, at = new Date()): Todo {
  const now = at.toISOString();
  const repeat = input.repeat ?? null;
  const todo: TodoRow = {
    id: ulid(), title: input.title, gist: input.gist ?? "", description: input.description ?? "",
    project: input.project ?? "", status: "open", stage: input.stage ?? "todo", cover: input.cover ?? "",
    link_cover: "", thumb: json(input.thumb), origin: json(input.origin), steps: JSON.stringify(input.steps ?? []), repeat,
    series_id: repeat ? ulid() : null, repeat_parent: null, revision: 0,
    priority: (input.priority ?? 0) as Todo["priority"],
    due_at: date("due_at", input.due_at, timeZone) ?? null,
    remind_at: date("remind_at", input.remind_at, timeZone) ?? null,
    reminded_at: null, source: input.source ?? "me", created_at: now, updated_at: now, done_at: null,
  };
  save(db, todo);
  return asTodo(todo);
}

export function updateTodo(db: Db, id: string, patch: TodoPatch, timeZone: string, at = new Date()): Todo {
  return db.transaction(() => {
    const current = getRow(db, id);
    const now = at.toISOString();
    const next = { ...current };
    for (const key of ["title", "gist", "description", "project", "stage", "source"] as const) {
      if (patch[key] !== undefined) Object.assign(next, { [key]: patch[key] });
    }
    if (patch.cover !== undefined && patch.cover !== asTodo(current).cover) {
      next.cover = patch.cover;
      next.link_cover = "";
    }
    if (current.link_cover && todoLink(next) !== todoLink(current)) next.link_cover = "";
    if (patch.thumb !== undefined) next.thumb = json(patch.thumb);
    if (patch.origin !== undefined) next.origin = json(patch.origin);
    if (patch.steps !== undefined) next.steps = JSON.stringify(patch.steps);
    if (patch.priority !== undefined) next.priority = patch.priority as Todo["priority"];
    if (patch.repeat !== undefined) {
      next.repeat = patch.repeat;
      // Finished occurrences keep their series membership, including after turning the repeat off.
      if (next.repeat && !next.series_id) next.series_id = ulid();
    }

    const due = date("due_at", patch.due_at, timeZone);
    if (due !== undefined) next.due_at = due;
    const remind = date("remind_at", patch.remind_at, timeZone);
    if (remind !== undefined && remind !== current.remind_at) {
      next.remind_at = remind;
      next.reminded_at = null;
    }
    const reminded = date("reminded_at", patch.reminded_at, timeZone);
    if (reminded !== undefined && reminded !== current.reminded_at) next.reminded_at = reminded;

    if (patch.status !== undefined && patch.status !== current.status) {
      next.status = patch.status;
      next.done_at = patch.status === "done" ? now : null;
      const child = db.prepare("SELECT id FROM todos WHERE repeat_parent = ?").get(id);
      if (next.status === "done" && next.repeat && !child) {
        const day = repeatDay(next.repeat, at, timeZone);
        save(db, {
          ...next, id: ulid(), status: "open", stage: "todo", repeat_parent: id, revision: 0,
          steps: JSON.stringify(asTodo(next).steps.map((step) => ({ ...step, done: false }))),
          due_at: onDay(next.due_at, day, timeZone), remind_at: onDay(next.remind_at, day, timeZone),
          reminded_at: null, created_at: now, updated_at: now, done_at: null,
        });
      }
      if (next.status === "open") {
        db.prepare("DELETE FROM todos WHERE repeat_parent = ? AND revision = 0").run(id);
      }
    }

    if (JSON.stringify(next) !== JSON.stringify(current)) {
      next.updated_at = now;
      next.revision++;
      save(db, next);
    }
    return asTodo(next);
  }).immediate();
}

/** A missed routine rolls forward in place before reminders are sent. */
export function rollMissedTodos(db: Db, timeZone: string, now = new Date()): void {
  const { before, target } = missedDay(now, timeZone);
  db.transaction(() => {
    const rows = db.prepare(
      "SELECT * FROM todos WHERE status = 'open' AND repeat IN ('daily','weekdays') AND coalesce(due_at, remind_at) < ?",
    ).all(before) as TodoRow[];
    for (const row of rows) {
      save(db, {
        ...row, due_at: onDay(row.due_at, target, timeZone), remind_at: onDay(row.remind_at, target, timeZone),
        reminded_at: null, updated_at: now.toISOString(),
      });
    }
  }).immediate();
}

export function deleteTodo(db: Db, id: string): void {
  const result = db.prepare("DELETE FROM todos WHERE id = ?").run(id);
  if (result.changes === 0) throw notFound("Todo");
}

/**
 * Overdue = due before today began, today = due today (both in the user's timezone).
 * Upcoming reminders = unsent reminders in the next seven days.
 */
export function getToday(db: Db, timeZone: string, now = new Date()): Today {
  const { start, end } = localDayBounds(now, timeZone);
  const overdue = (db
    .prepare("SELECT * FROM todos WHERE status = 'open' AND due_at < ? ORDER BY due_at, priority DESC")
    .all(start.toISOString()) as TodoRow[]).map(asTodo);
  const today = (db
    .prepare(
      "SELECT * FROM todos WHERE status = 'open' AND due_at >= ? AND due_at < ? ORDER BY priority DESC, due_at",
    )
    .all(start.toISOString(), end.toISOString()) as TodoRow[]).map(asTodo);
  const horizon = new Date(now.getTime() + UPCOMING_DAYS * 86_400_000);
  const upcoming = (db
    .prepare(
      `SELECT * FROM todos WHERE status = 'open' AND reminded_at IS NULL AND remind_at > ? AND remind_at <= ?
       ORDER BY remind_at LIMIT 20`,
    )
    .all(now.toISOString(), horizon.toISOString()) as TodoRow[]).map(asTodo);
  return { overdue, today, upcoming_reminders: upcoming, new_captures: db.prepare("SELECT count(*) FROM captures WHERE status IN ('new','waiting','failed')").pluck().get() as number };
}

/** Reminders the scheduler still has to send. */
export function pendingReminders(db: Db, now = new Date()): Todo[] {
  return (db
    .prepare(
      "SELECT * FROM todos WHERE status = 'open' AND reminded_at IS NULL AND remind_at <= ? ORDER BY remind_at",
    )
    .all(now.toISOString()) as TodoRow[]).map(asTodo);
}

/**
 * What a polling client (the desktop app) should notify about: due and unsent, or sent very recently.
 * Without the recent window the scheduler would mark a reminder before the poller could ever see it.
 */
export function dueReminders(db: Db, now = new Date()): Todo[] {
  const recent = new Date(now.getTime() - REMINDER_VISIBLE_MS).toISOString();
  return (db
    .prepare(
      `SELECT * FROM todos WHERE status = 'open' AND remind_at <= ? AND (reminded_at IS NULL OR reminded_at >= ?)
       ORDER BY remind_at`,
    )
    .all(now.toISOString(), recent) as TodoRow[]).map(asTodo);
}

/** Mark a reminder as sent, unless it was rescheduled while we were sending it. */
export function markReminded(db: Db, todo: Pick<Todo, "id" | "remind_at">, now = new Date()): void {
  db.prepare("UPDATE todos SET reminded_at = ?, revision = revision + 1 WHERE id = ? AND remind_at = ? AND reminded_at IS NULL").run(
    now.toISOString(),
    todo.id,
    todo.remind_at,
  );
}
