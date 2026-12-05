import type { Capture, CaptureInput, CaptureStatus } from "@thirdeye/contract/live";
import { ulid } from "ulid";
import type { AppContext } from "../context.js";
import { badRequest, HttpError, notFound } from "../errors.js";
import { recordActivity, trackRow } from "../repo/activity.js";
import { likePattern } from "../repo/sql.js";

type Row = Omit<Capture, "files" | "kind" | "from" | "links"> & {
  files: string; origin: Capture["from"]; links: string; attempts: number; retry_at: string | null;
};
type Patch = Partial<Pick<Capture, "content" | "title" | "status">>;
const PARKED = -1;

export function isBareLink(content: string) {
  if (/\s/.test(content)) return false;
  const url = URL.parse(content);
  return !!url && ["https:", "http:"].includes(url.protocol);
}

function kind(content: string, files: Capture["files"]): Capture["kind"] {
  if (!files.length) return isBareLink(content) ? "link" : "text";
  const kinds = new Set(files.map((file) =>
    file.mime.startsWith("audio/") ? "voice" : file.mime.startsWith("image/") ? "image" : "file"));
  return content || kinds.size > 1 ? "mixed" : [...kinds][0]!;
}

export class CaptureStore {
  constructor(private readonly ctx: AppContext) {}

  private asCapture({ origin, files, links, attempts: _attempts, retry_at: _retry, ...row }: Row): Capture {
    const refs = (JSON.parse(files) as string[]).map((id) => this.ctx.files.get(id));
    return { ...row, from: origin, files: refs, links: JSON.parse(links), kind: kind(row.content, refs) };
  }

  private row(id: string): Row {
    const row = this.ctx.db.prepare("SELECT * FROM captures WHERE id = ?").get(id) as Row | undefined;
    if (!row) throw notFound("Capture");
    return row;
  }

  get(id: string) { return this.asCapture(this.row(id)); }

  list(status?: CaptureStatus, query?: string) {
    const like = query ? likePattern(query) : null;
    const rows = this.ctx.db.prepare(`SELECT * FROM captures WHERE (? IS NULL OR status = ?)
      AND (? IS NULL OR title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\'
        OR note LIKE ? ESCAPE '\\' OR transcript LIKE ? ESCAPE '\\')
      ORDER BY created_at DESC, id DESC`).all(status ?? null, status ?? null, like, like, like, like, like) as Row[];
    return rows.map((row) => this.asCapture(row));
  }

  private insert(input: CaptureInput, now: Date) {
    const content = input.content?.trim() ?? "";
    const ids = [...new Set(input.files ?? [])];
    if (!content && !ids.length) throw badRequest("Add some words or a file");
    for (const id of ids) this.ctx.files.get(id);
    const id = ulid();
    this.ctx.db.prepare("INSERT INTO captures (id, content, files, origin, attempts, retry_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(id, content, JSON.stringify(ids), input.from ?? "app", input.process === false ? PARKED : 0,
        input.process === true ? "" : null, now.toISOString());
    return this.get(id);
  }

  add(input: CaptureInput, actor = "me", now = new Date()) {
    const { db } = this.ctx;
    return db.transaction(() => {
      const recent = db.prepare(`SELECT * FROM captures WHERE content = ? AND status <> 'dismissed'
        AND created_at >= ? ORDER BY created_at DESC, id DESC`).all(
        input.content?.trim() ?? "", new Date(now.getTime() - 120_000).toISOString()) as Row[];
      const fileKey = (files: string[]) => JSON.stringify([...new Set(files)].sort());
      const duplicate = recent.find((row) => fileKey(JSON.parse(row.files)) === fileKey(input.files ?? []));
      if (duplicate) return { value: this.asCapture(duplicate) };
      if (actor === "me") return { value: this.insert(input, now) };
      return trackRow(db, { actor, kind: "capture", action: "add", title: "Added a capture", ref: "" },
        () => this.insert(input, now), (capture) => capture.id);
    }).immediate();
  }

  private editable(id: string) {
    const row = this.row(id);
    if (row.status === "working") throw new HttpError(409, "Wait for this capture to finish before changing it");
    return row;
  }

  update(id: string, patch: Patch, actor: string) {
    return trackRow(this.ctx.db, { actor, kind: "capture", action: "update", title: "Updated a capture", ref: id }, () => {
      const row = this.editable(id);
      const content = patch.content?.trim() ?? row.content;
      if (!content && row.files === "[]") throw badRequest("Keep some words or a file in the capture");
      const status = patch.status ?? row.status;
      const processed = status === "new" ? null : status !== row.status ? new Date().toISOString() : row.processed_at;
      this.ctx.db.prepare(`UPDATE captures SET content = ?, title = ?, status = ?, processed_at = ?,
        retry_at = CASE WHEN status = ? THEN retry_at END WHERE id = ?`)
        .run(content, patch.title ?? row.title, status, processed, status, id);
      return this.get(id);
    });
  }

  remove(id: string, actor: string) {
    return trackRow(this.ctx.db, { actor, kind: "capture", action: "delete", title: "Deleted a capture", ref: id }, () => {
      this.editable(id);
      this.ctx.db.prepare("DELETE FROM captures WHERE id = ?").run(id);
      return { ok: true };
    });
  }

  merge(ids: string[], actor: string) {
    const { db } = this.ctx;
    return db.transaction(() => {
      const rows = [...new Set(ids)].map((id) => this.editable(id));
      if (rows.length < 2) throw badRequest("Choose at least two different captures");
      const captures = rows.map((row) => this.asCapture(row));
      const content = [...new Set(captures.map((capture) => capture.content).filter(Boolean))].join("\n\n");
      const files = [...new Set(captures.flatMap((capture) => capture.files.map((file) => file.id)))];
      if (content.length > 160_000 || files.length > 40) throw badRequest("Those captures are too large to merge");
      const value = this.insert({ content, files, from: captures[0]!.from,
        process: rows.every((row) => row.attempts === PARKED) ? false : undefined }, new Date());
      const transcript = [...new Set(captures.map((capture) => capture.transcript).filter(Boolean))].join("\n\n");
      const links = captures.flatMap((capture) => capture.links);
      const uniqueLinks = [...new Map(links.map((link) => [`${link.kind}:${link.ref}`, link])).values()];
      db.prepare("UPDATE captures SET transcript = ?, links = ? WHERE id = ?").run(transcript, JSON.stringify(uniqueLinks), value.id);
      for (const row of rows) db.prepare("DELETE FROM captures WHERE id = ?").run(row.id);
      const activity = recordActivity(db, { actor, kind: "capture", action: "add", title: "Merged captures", ref: value.id }, {
        before: Object.fromEntries([[value.id, null], ...rows.map((row) => [row.id, row])]),
        after: Object.fromEntries([[value.id, this.row(value.id)], ...rows.map((row) => [row.id, null])]),
      });
      return { value: this.get(value.id), activity };
    }).immediate();
  }

  retry(id: string, answer?: string) {
    const row = this.editable(id);
    if (answer && row.status !== "waiting") throw badRequest("This capture is not waiting for an answer");
    if (row.status === "dismissed") throw new HttpError(409, "Restore the capture before retrying it");
    const content = answer ? `${row.content}\n\nQuestion: ${row.note}\nAnswer from the owner: ${answer}`.trim() : row.content;
    if (content.length > 160_000) throw badRequest("The capture is too large to add this answer");
    this.ctx.db.prepare("UPDATE captures SET content = ?, status = 'new', attempts = 0, retry_at = '', processed_at = NULL WHERE id = ?")
      .run(content, id);
    return this.get(id);
  }

  next(auto: boolean, now: Date): string | undefined {
    return this.ctx.db.prepare(`SELECT id FROM captures
      WHERE (status = 'new' AND attempts <> ? AND (? OR retry_at = ''))
         OR (status = 'failed' AND retry_at IS NOT NULL AND retry_at <> '' AND retry_at <= ?)
      ORDER BY created_at, id LIMIT 1`).pluck().get(PARKED, Number(auto), now.toISOString()) as string | undefined;
  }

  recover() {
    const now = new Date();
    return this.ctx.db.prepare(`UPDATE captures SET status = 'failed',
      retry_at = CASE WHEN attempts < 3 THEN ? END, processed_at = ?,
      note = CASE WHEN attempts < 3 THEN '3rdEye stopped before this finished. It will try again shortly.'
        ELSE '3rdEye stopped several times while reading this. Try again with another model.' END
      WHERE status = 'working'`).run(new Date(+now + 5_000).toISOString(), now.toISOString()).changes;
  }

  resumeAfterStop(id: string) {
    const { attempts } = this.row(id);
    return attempts < 3 ? new Date(Date.now() + 5_000).toISOString() : null;
  }

  claim(id: string) {
    this.ctx.db.prepare("UPDATE captures SET status = 'working', attempts = attempts + 1, note = '' WHERE id = ?").run(id);
    return this.get(id);
  }

  transcript(id: string, text: string) {
    this.ctx.db.prepare("UPDATE captures SET transcript = ? WHERE id = ? AND status = 'working'").run(text, id);
  }

  finish(id: string, result: { status: CaptureStatus; note: string; title?: string; retryAt?: string | null; links: Capture["links"] }) {
    this.ctx.db.prepare(`UPDATE captures SET status = ?, note = ?, title = coalesce(?, title),
      retry_at = CASE WHEN ? = 'new' AND retry_at = '' THEN '' ELSE ? END,
      processed_at = ?, links = ? WHERE id = ? AND status = 'working'`).run(
      result.status, result.note, result.title ?? null, result.status, result.retryAt ?? null,
      result.status === "new" ? null : new Date().toISOString(), JSON.stringify(result.links), id);
  }

  linkChat(id: string, sessionId: string) {
    const { links } = this.get(id);
    links.push({ kind: "chat", ref: sessionId, title: "Capture chat" });
    this.ctx.db.prepare("UPDATE captures SET session_id = ?, links = ? WHERE id = ?").run(sessionId, JSON.stringify(links), id);
  }
}
