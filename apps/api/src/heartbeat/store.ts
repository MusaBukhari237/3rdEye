import type { HeartbeatFinding, HeartbeatRun, HeartbeatRunDetails, HeartbeatStep, Thumb } from "@thirdeye/contract/live";
import { monotonicFactory, ulid } from "ulid";
import type { AppContext } from "../context.js";
import { HttpError, notFound } from "../errors.js";
import type { z } from "zod";
import type { finding } from "./plan.js";

export type FindingInput = z.output<typeof finding>;
type RunRow = {
  id: string; started_at: string; finished_at: string | null; scheduled_for: string | null;
  status: "running" | "done" | "failed"; trigger: "schedule" | "manual";
  summary: string; error: string; stopped: number; model: string; parts: string;
};
type FindingRow = {
  id: string; run_id: string; source: string; title: string; detail: string; url: string;
  todo_id: string | null; state: "new" | "kept" | "dismissed"; thumb: string | null;
};
const nextId = monotonicFactory();
const asFinding = ({ thumb, ...row }: FindingRow): HeartbeatFinding => ({ ...row, thumb: thumb ? JSON.parse(thumb) as Thumb : null });

export class HeartbeatStore {
  constructor(private readonly ctx: AppContext) {}
  private get db() { return this.ctx.db; }

  private asRun({ stopped, parts, scheduled_for: _slot, ...row }: RunRow): HeartbeatRun {
    const findings = (this.db.prepare("SELECT * FROM heartbeat_findings WHERE run_id = ? ORDER BY rowid")
      .all(row.id) as FindingRow[]).map(asFinding);
    return { ...row, stopped: !!stopped, parts: JSON.parse(parts) as string[], findings };
  }

  runs(before?: string, limit = 20, runningFirst = false): HeartbeatRun[] {
    const cursor = before ? this.db.prepare("SELECT started_at FROM heartbeat_runs WHERE id = ?").pluck().get(before) as string | undefined : null;
    const time = before ? cursor ?? (Number.isFinite(Date.parse(before)) ? new Date(before).toISOString() : "") : null;
    return (this.db.prepare(`SELECT * FROM heartbeat_runs WHERE ? IS NULL OR started_at < ?
      OR (started_at = ? AND id < ? AND ? = 1)
      ORDER BY CASE WHEN ? THEN status = 'running' END DESC, started_at DESC, id DESC LIMIT ?`)
      .all(time, time, time, before ?? "", Number(!!cursor), Number(runningFirst), limit) as RunRow[]).map((row) => this.asRun(row));
  }

  details(id: string): HeartbeatRunDetails {
    const row = this.db.prepare("SELECT * FROM heartbeat_runs WHERE id = ?").get(id) as RunRow | undefined;
    if (!row) throw notFound("Heartbeat run");
    const steps = this.db.prepare(`SELECT id, run_id, part, kind, title, detail, at, activity_id
      FROM heartbeat_steps WHERE run_id = ? ORDER BY seq`).all(id) as HeartbeatStep[];
    return { ...this.asRun(row), steps };
  }

  recover() {
    const running = this.db.prepare("SELECT id FROM heartbeat_runs WHERE status = 'running'").pluck().all() as string[];
    for (const id of running) {
      const detail = "3rdEye stopped before this heartbeat finished.";
      this.step(id, "brain", "problem", "Heartbeat interrupted", detail);
      this.finish(id, { error: detail });
    }
  }

  previous() {
    const since = this.db.prepare("SELECT max(started_at) FROM heartbeat_runs WHERE status = 'done' AND stopped = 0").pluck().get() as string | null;
    return since ? new Date(since) : new Date(Date.now() - 86_400_000);
  }

  scheduled(at: string) {
    return !!this.db.prepare("SELECT 1 FROM heartbeat_runs WHERE scheduled_for = ?").get(at);
  }

  claim(parts: string[], now: Date, slot?: string) {
    return this.db.transaction(() => {
      if (this.db.prepare("SELECT 1 FROM heartbeat_runs WHERE status = 'running'").get()) {
        if (slot) return undefined;
        throw new HttpError(409, "A heartbeat is already running");
      }
      if (slot && this.scheduled(slot)) return undefined;
      const id = nextId(now.getTime());
      this.db.prepare(`INSERT INTO heartbeat_runs (id, started_at, status, trigger, scheduled_for, parts)
        VALUES (?, ?, 'running', ?, ?, ?)`).run(id, now.toISOString(), slot ? "schedule" : "manual", slot ?? null, JSON.stringify(parts));
      return this.details(id);
    }).immediate();
  }

  finish(id: string, { model = "", summary = "", error = "", stopped = false }: {
    model?: string; summary?: string; error?: string; stopped?: boolean;
  }) {
    this.db.prepare(`UPDATE heartbeat_runs SET model = ?, summary = ?, error = ?, stopped = ?, status = ?,
      finished_at = ? WHERE id = ? AND status = 'running'`)
      .run(model, summary, error, Number(stopped), error ? "failed" : "done", new Date().toISOString(), id);
    this.ctx.live.changed("heartbeat");
  }

  step(run_id: string, part: string, kind: HeartbeatStep["kind"], title: string, detail = "", activity_id?: string) {
    const step: HeartbeatStep = { id: ulid(), run_id, part, kind, title: title.slice(0, 500), detail: detail.slice(0, 4_000),
      at: new Date().toISOString(), activity_id: activity_id ?? null };
    this.db.prepare(`INSERT INTO heartbeat_steps (id, run_id, part, kind, title, detail, at, activity_id)
      VALUES (@id, @run_id, @part, @kind, @title, @detail, @at, @activity_id)`).run(step);
    this.ctx.live.emit({ type: "step", step });
  }

  finding(id: string) {
    const row = this.db.prepare("SELECT * FROM heartbeat_findings WHERE id = ?").get(id) as FindingRow | undefined;
    if (!row) throw notFound("Finding");
    return asFinding(row);
  }

  addFinding(runId: string, source: string, input: FindingInput) {
    if (input.todo_id && !this.db.prepare("SELECT 1 FROM todos WHERE id = ?").get(input.todo_id)) throw notFound("To-do");
    const id = ulid();
    this.db.prepare(`INSERT INTO heartbeat_findings (id, run_id, source, title, detail, url, todo_id, thumb)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, runId, source, input.title, input.detail, input.url ?? "",
      input.todo_id ?? null, input.thumb ? JSON.stringify(input.thumb) : null);
    return this.finding(id);
  }

  setFinding(id: string, state: FindingRow["state"], todo?: string) {
    this.db.prepare("UPDATE heartbeat_findings SET state = ?, todo_id = coalesce(?, todo_id) WHERE id = ?")
      .run(state, todo ?? null, id);
    return this.finding(id);
  }
}
