import type { Activity } from "@thirdeye/contract";
import { monotonicFactory } from "ulid";
import type { Db } from "../db/index.js";
import { HttpError, notFound } from "../errors.js";
import type { MemoryVault, NoteChanges } from "../memory/vault.js";

const nextId = monotonicFactory();
const tables = {
  todo: "todos", library: "library_items", capture: "captures", finding: "heartbeat_findings",
} as const;
type RowKind = keyof typeof tables;
type Row = Record<string, string | number | null>;
type RowChanges = { before: Record<string, Row | null>; after: Record<string, Row | null> };
type Changes = RowChanges | NoteChanges;
type ActivityRow = Omit<Activity, "can_undo"> & { session_id: string | null; changes: string };
type Action = Pick<Activity, "actor" | "kind" | "action" | "title" | "ref">;

function asActivity({ changes, session_id: _session, ...row }: ActivityRow): Activity {
  return { ...row, can_undo: !row.undone_at && changes !== "{}" };
}

export function listActivity(db: Db, limit: number): Activity[] {
  return (db.prepare("SELECT * FROM activity ORDER BY at DESC, id DESC LIMIT ?").all(limit) as ActivityRow[]).map(asActivity);
}

export function recordActivity(db: Db, action: Action, changes: Changes | Record<string, never>, at = new Date()): Activity {
  const row = { ...action, id: nextId(at.getTime()), at: at.toISOString(),
    session_id: null, undone_at: null, changes: JSON.stringify(changes) };
  db.prepare(
    "INSERT INTO activity (id, at, actor, kind, action, title, ref, changes) VALUES (@id, @at, @actor, @kind, @action, @title, @ref, @changes)",
  ).run(row);
  return asActivity(row);
}

export function attachActivity(db: Db, id: string, sessionID: string, actor: Activity["actor"]): Activity | undefined {
  return db.transaction(() => {
    const result = db.prepare("UPDATE activity SET session_id = ?, actor = ? WHERE id = ? AND session_id IS NULL")
      .run(sessionID, actor, id);
    if (result.changes === 0) return undefined;
    return asActivity(db.prepare("SELECT * FROM activity WHERE id = ?").get(id) as ActivityRow);
  }).immediate();
}

function row(db: Db, kind: RowKind, id: string): Row | null {
  return (db.prepare(`SELECT * FROM ${tables[kind]} WHERE id = ?`).get(id) as Row | undefined) ?? null;
}

function rows(db: Db, kind: RowKind, id: string): Record<string, Row | null> {
  const result: Record<string, Row | null> = { [id]: row(db, kind, id) };
  if (kind === "todo") {
    const child = db.prepare("SELECT * FROM todos WHERE repeat_parent = ?").get(id) as Row | undefined;
    if (child) result[String(child.id)] = child;
  }
  return result;
}

/** Filled in by the app after a save. They don't count as a change someone made since. */
const ENRICHED = ["link_cover", "thumb"];

function sameRow(kind: RowKind, a: Row | null, b: Row | null, ignore: string[] = ["link_cover"]): boolean {
  if (!a || !b) return a === b;
  const skip = new Set(kind === "todo" ? ignore : []);
  // Snapshots from before a migration don't have its new columns.
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => skip.has(key) || (a[key] ?? null) === (b[key] ?? null));
}

export function trackRow<T>(
  db: Db, action: Action & { kind: RowKind }, work: () => T, addedId?: (value: T) => string,
): { value: T; activity?: Activity } {
  return db.transaction(() => {
    const before = addedId ? {} : rows(db, action.kind, action.ref);
    const value = work();
    const ref = addedId ? addedId(value) : action.ref;
    const after = rows(db, action.kind, ref);
    const changes: RowChanges = { before: {}, after: {} };
    for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (sameRow(action.kind, before[id] ?? null, after[id] ?? null)) continue;
      changes.before[id] = before[id] ?? null;
      changes.after[id] = after[id] ?? null;
    }
    const activity = Object.keys(changes.after).length ? recordActivity(db, { ...action, ref }, changes) : undefined;
    return { value, activity };
  }).immediate();
}

function undoRows(db: Db, kind: RowKind, { before, after }: RowChanges): void {
  for (const [id, expected] of Object.entries(after)) {
    if (!sameRow(kind, row(db, kind, id), expected, ENRICHED)) throw new HttpError(409, "This item has changed since the agent acted");
  }
  for (const [id, value] of Object.entries(before)) {
    if (!value) db.prepare(`DELETE FROM ${tables[kind]} WHERE id = ?`).run(id);
  }
  for (const value of Object.values(before)) {
    if (!value) continue;
    const columns = Object.keys(value);
    db.prepare(
      `INSERT INTO ${tables[kind]} (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})
       ON CONFLICT (id) DO UPDATE SET ${columns.filter((key) => key !== "id").map((key) => `${key} = excluded.${key}`).join(",")}`,
    ).run(...Object.values(value));
  }
}

export function undoActivity(db: Db, vault: MemoryVault, id: string): Activity {
  return db.transaction(() => {
    const entry = db.prepare("SELECT * FROM activity WHERE id = ?").get(id) as ActivityRow | undefined;
    if (!entry) throw notFound("Activity");
    if (entry.kind === "app" || !asActivity(entry).can_undo) throw new HttpError(409, "This change cannot be undone");
    if (entry.kind === "memory") vault.undo(JSON.parse(entry.changes));
    else undoRows(db, entry.kind, JSON.parse(entry.changes));
    entry.undone_at = new Date().toISOString();
    db.prepare("UPDATE activity SET undone_at = ? WHERE id = ?").run(entry.undone_at, id);
    return asActivity(entry);
  }).immediate();
}
