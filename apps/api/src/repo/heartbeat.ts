import type { HeartbeatFinding, HeartbeatRun } from "@thirdeye/contract";
import { monotonicFactory, ulid } from "ulid";
import type { Db } from "../db/index.js";
import { HttpError, notFound } from "../errors.js";

type RunRow = Omit<HeartbeatRun, "findings">;
export type FindingInput = Pick<HeartbeatFinding, "source" | "title" | "detail"> &
  Partial<Pick<HeartbeatFinding, "url" | "todo_id">>;

const nextId = monotonicFactory();
const fields = "id, source, title, detail, url, todo_id, state";

function withFindings(db: Db, run: RunRow): HeartbeatRun {
  return { ...run, findings: db.prepare(
    `SELECT ${fields} FROM heartbeat_findings WHERE run_id = ? ORDER BY rowid`,
  ).all(run.id) as HeartbeatFinding[] };
}

export function listHeartbeatRuns(db: Db): HeartbeatRun[] {
  return (db.prepare(
    "SELECT id, started_at, finished_at, status, trigger, summary, error FROM heartbeat_runs ORDER BY started_at DESC, id DESC LIMIT 10",
  ).all() as RunRow[]).map((run) => withFindings(db, run));
}

export function lastHeartbeatId(db: Db): string | undefined {
  return (db.prepare("SELECT id FROM heartbeat_runs ORDER BY started_at DESC, id DESC LIMIT 1").get() as { id: string } | undefined)?.id;
}

export function lastSuccessfulHeartbeatStart(db: Db): string | undefined {
  return (db.prepare("SELECT started_at FROM heartbeat_runs WHERE status = 'done' ORDER BY started_at DESC LIMIT 1")
    .get() as { started_at: string } | undefined)?.started_at;
}

export function claimHeartbeat(db: Db, now: Date, scheduledFor?: string): HeartbeatRun | undefined {
  return db.transaction(() => {
    if (db.prepare("SELECT 1 FROM heartbeat_runs WHERE status = 'running'").get()) {
      if (scheduledFor) return undefined;
      throw new HttpError(409, "A heartbeat is already running");
    }
    if (scheduledFor && db.prepare("SELECT 1 FROM heartbeat_runs WHERE scheduled_for >= ?").get(scheduledFor)) return undefined;
    const run: HeartbeatRun = {
      id: nextId(now.getTime()), started_at: now.toISOString(), finished_at: null, status: "running",
      trigger: scheduledFor ? "schedule" : "manual", summary: "", error: "", findings: [],
    };
    db.prepare("INSERT INTO heartbeat_runs (id, started_at, status, trigger, scheduled_for) VALUES (?, ?, ?, ?, ?)")
      .run(run.id, run.started_at, run.status, run.trigger, scheduledFor ?? null);
    return run;
  }).immediate();
}

export function finishHeartbeat(db: Db, id: string, now: Date, summary: string, error = ""): void {
  db.prepare(
    "UPDATE heartbeat_runs SET status = ?, summary = ?, error = ?, finished_at = ? WHERE id = ? AND status = 'running'",
  ).run(error ? "failed" : "done", summary, error, now.toISOString(), id);
}

export function recoverHeartbeats(db: Db, now: Date): void {
  db.prepare("UPDATE heartbeat_runs SET status = 'failed', error = ?, finished_at = ? WHERE status = 'running'")
    .run("The API restarted before this heartbeat finished", now.toISOString());
}

export function addFinding(db: Db, runId: string, input: FindingInput): HeartbeatFinding {
  if (input.todo_id && !db.prepare("SELECT 1 FROM todos WHERE id = ?").get(input.todo_id)) throw notFound("Todo");
  const finding: HeartbeatFinding = {
    id: ulid(), source: input.source, title: input.title, detail: input.detail, url: input.url ?? "",
    todo_id: input.todo_id ?? null, state: "new",
  };
  db.prepare(
    `INSERT INTO heartbeat_findings (run_id, ${fields}) VALUES (@run_id, @id, @source, @title, @detail, @url, @todo_id, @state)`,
  ).run({ ...finding, run_id: runId });
  return finding;
}

export function updateFinding(db: Db, id: string, state: HeartbeatFinding["state"]): HeartbeatFinding {
  const found = db.prepare(`UPDATE heartbeat_findings SET state = ? WHERE id = ? RETURNING ${fields}`)
    .get(state, id) as HeartbeatFinding | undefined;
  if (!found) throw notFound("Heartbeat finding");
  return found;
}
