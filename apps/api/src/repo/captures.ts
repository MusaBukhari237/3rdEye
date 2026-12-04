import type { Capture } from "@thirdeye/contract";
import { ulid } from "ulid";
import type { Db } from "../db/index.js";
import { notFound } from "../errors.js";

export function getCapture(db: Db, id: string): Capture {
  const row = db.prepare("SELECT * FROM captures WHERE id = ?").get(id) as Capture | undefined;
  if (!row) throw notFound("Capture");
  return row;
}

export function listCaptures(db: Db, status?: Capture["status"] | "all"): Capture[] {
  if (status && status !== "all") {
    return db
      .prepare("SELECT * FROM captures WHERE status = ? ORDER BY created_at DESC, rowid DESC")
      .all(status) as Capture[];
  }
  return db.prepare("SELECT * FROM captures ORDER BY created_at DESC, rowid DESC").all() as Capture[];
}

export function createCapture(db: Db, input: Pick<Capture, "kind" | "content">): Capture {
  // A double tap (or a retried request) must not create the same capture twice.
  const since = new Date(Date.now() - 2 * 60_000).toISOString();
  const duplicate = db
    .prepare("SELECT * FROM captures WHERE content = ? AND status = 'new' AND created_at >= ? ORDER BY created_at DESC LIMIT 1")
    .get(input.content, since) as Capture | undefined;
  if (duplicate) return duplicate;
  const capture: Capture = {
    id: ulid(),
    kind: input.kind,
    content: input.content,
    status: "new",
    note: "",
    created_at: new Date().toISOString(),
    processed_at: null,
  };
  db.prepare(
    `INSERT INTO captures (id, kind, content, status, note, created_at, processed_at)
     VALUES (@id, @kind, @content, @status, @note, @created_at, @processed_at)`,
  ).run(capture);
  return capture;
}

export function updateCapture(
  db: Db,
  id: string,
  patch: { status?: Capture["status"]; note?: string },
): Capture {
  const next: Capture = { ...getCapture(db, id) };
  if (patch.note !== undefined) next.note = patch.note;
  if (patch.status !== undefined && patch.status !== next.status) {
    next.status = patch.status;
    next.processed_at = patch.status === "new" ? null : new Date().toISOString();
  }
  db.prepare("UPDATE captures SET status=@status, note=@note, processed_at=@processed_at WHERE id=@id").run(next);
  return next;
}

export function countNewCaptures(db: Db): number {
  const row = db.prepare("SELECT COUNT(*) AS n FROM captures WHERE status = 'new'").get() as { n: number };
  return row.n;
}
