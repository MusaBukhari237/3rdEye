import type { LibraryItem, LibraryStatus, LibraryTreeNode, Platform } from "@thirdeye/contract";
import { ulid } from "ulid";
import type { Db } from "../db/index.js";
import { HttpError, notFound } from "../errors.js";
import { likePattern } from "./sql.js";

const COLUMNS =
  "id, url, title, status, platform, department, category, topic, summary, note_path, error, created_at, updated_at";

const IN_PROGRESS: LibraryStatus[] = ["downloading", "analyzing", "filing"];
export const MAX_ATTEMPTS = 3;

export type LibraryPatch = Partial<
  Pick<
    LibraryItem,
    "title" | "status" | "platform" | "department" | "category" | "topic" | "summary" | "note_path" | "error"
  >
>;

export function findLibraryItem(db: Db, id: string): LibraryItem | undefined {
  return db.prepare(`SELECT ${COLUMNS} FROM library_items WHERE id = ?`).get(id) as LibraryItem | undefined;
}

export function getLibraryItem(db: Db, id: string): LibraryItem {
  const item = findLibraryItem(db, id);
  if (!item) throw notFound("Library item");
  return item;
}

export function listLibrary(db: Db, filter: { status?: LibraryStatus | "all"; q?: string } = {}): LibraryItem[] {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.status && filter.status !== "all") {
    where.push("status = ?");
    params.push(filter.status);
  }
  if (filter.q) {
    const fields = ["title", "summary", "url", "department", "category", "topic"];
    where.push(`(${fields.map((f) => `${f} LIKE ? ESCAPE '\\'`).join(" OR ")})`);
    params.push(...fields.map(() => likePattern(filter.q!)));
  }
  const sql = `SELECT ${COLUMNS} FROM library_items ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY created_at DESC, id DESC`;
  return db.prepare(sql).all(...params) as LibraryItem[];
}

/**
 * Queue a URL. A URL already in the library is returned as it is (filing it twice would count one
 * source as two agreeing sources); if that earlier try failed, it is queued again.
 */
export function queueUrl(db: Db, url: string, platform: Platform): LibraryItem {
  const existing = db
    .prepare(`SELECT ${COLUMNS} FROM library_items WHERE url = ? ORDER BY created_at DESC LIMIT 1`)
    .get(url) as LibraryItem | undefined;
  if (existing) return existing.status === "failed" ? requeue(db, existing.id) : existing;

  const now = new Date().toISOString();
  const id = ulid();
  db.prepare(
    "INSERT INTO library_items (id, url, platform, status, created_at, updated_at) VALUES (?, ?, ?, 'queued', ?, ?)",
  ).run(id, url, platform, now, now);
  return getLibraryItem(db, id);
}

function requeue(db: Db, id: string): LibraryItem {
  db.prepare(
    "UPDATE library_items SET status = 'queued', error = '', attempts = 0, updated_at = ? WHERE id = ?",
  ).run(new Date().toISOString(), id);
  return getLibraryItem(db, id);
}

export function retryLibraryItem(db: Db, id: string): LibraryItem {
  const item = getLibraryItem(db, id);
  if (IN_PROGRESS.includes(item.status)) throw new HttpError(409, "This item is being processed right now");
  return requeue(db, id);
}

export function updateLibraryItem(db: Db, id: string, patch: LibraryPatch): LibraryItem {
  const entries = Object.entries(patch).filter(([, value]) => value !== undefined);
  getLibraryItem(db, id);
  const sets = [...entries.map(([key]) => `${key} = ?`), "updated_at = ?"];
  db.prepare(`UPDATE library_items SET ${sets.join(", ")} WHERE id = ?`).run(
    ...entries.map(([, value]) => value),
    new Date().toISOString(),
    id,
  );
  return getLibraryItem(db, id);
}

/**
 * After a restart: put interrupted items back in the queue. An item that was interrupted
 * MAX_ATTEMPTS times is probably what keeps killing the process, so it is failed instead.
 */
export function recoverInterrupted(db: Db): void {
  const now = new Date().toISOString();
  const marks = IN_PROGRESS.map(() => "?").join(",");
  db.prepare(
    `UPDATE library_items SET status = 'failed', error = ?, updated_at = ?
     WHERE status IN (${marks}) AND attempts >= ?`,
  ).run(`Processing was interrupted ${MAX_ATTEMPTS} times`, now, ...IN_PROGRESS, MAX_ATTEMPTS);
  db.prepare(`UPDATE library_items SET status = 'queued', updated_at = ? WHERE status IN (${marks})`).run(
    now,
    ...IN_PROGRESS,
  );
}

export function hasQueued(db: Db): boolean {
  return db.prepare("SELECT 1 FROM library_items WHERE status = 'queued' LIMIT 1").get() !== undefined;
}

/** Take the oldest queued item and mark it as started. */
export function claimNextQueued(db: Db): LibraryItem | undefined {
  return db.transaction(() => {
    const row = db
      .prepare("SELECT id FROM library_items WHERE status = 'queued' ORDER BY updated_at, rowid LIMIT 1")
      .get() as { id: string } | undefined;
    if (!row) return undefined;
    db.prepare(
      "UPDATE library_items SET status = 'downloading', error = '', attempts = attempts + 1, updated_at = ? WHERE id = ?",
    ).run(new Date().toISOString(), row.id);
    return findLibraryItem(db, row.id);
  })();
}

export function libraryTree(db: Db): LibraryTreeNode[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT department, category, topic FROM library_items
       WHERE status = 'done' AND department <> ''
       ORDER BY department COLLATE NOCASE, category COLLATE NOCASE, topic COLLATE NOCASE`,
    )
    .all() as { department: string; category: string; topic: string }[];

  const tree = new Map<string, Map<string, Set<string>>>();
  for (const { department, category, topic } of rows) {
    const categories = tree.get(department) ?? new Map<string, Set<string>>();
    tree.set(department, categories);
    if (!category) continue;
    const topics = categories.get(category) ?? new Set<string>();
    categories.set(category, topics);
    if (topic) topics.add(topic);
  }
  return [...tree].map(([department, categories]) => ({
    department,
    categories: [...categories].map(([category, topics]) => ({ category, topics: [...topics] })),
  }));
}
