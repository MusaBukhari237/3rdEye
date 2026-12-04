/**
 * Hands every new capture to the Brain agent, which turns it into a to-do, a note, a Library link,
 * or dismisses it, and records what it did with `capture_mark`.
 */
import type { Capture, Settings } from "@thirdeye/contract";
import type { Db } from "../db/index.js";
import { errorMessage } from "../errors.js";
import type { Logger } from "../log.js";
import type { OpencodeApi } from "../opencode/api.js";
import type { EventHub } from "../opencode/events.js";
import { ensureHomeMcp } from "../opencode/mcp.js";
import { replyText, runPrompt } from "../opencode/prompt.js";
import { getCapture, listCaptures, updateCapture } from "../repo/captures.js";
import { getSettings, ownerInstruction } from "../repo/settings.js";
import { describeNow } from "../time.js";

const POLL_MS = 20_000;
const TIMEOUT_MS = 5 * 60_000;
const MAX_ATTEMPTS = 2;

export interface CaptureWorkerDeps {
  db: Db;
  api: OpencodeApi;
  events: EventHub;
  logger: Logger;
  pollMs?: number;
  readRules?: () => string | undefined;
}

export function capturePrompt(capture: Capture, now: string): string {
  return [
    `Process this capture the owner just saved (capture id: ${capture.id}). ${now}`,
    "",
    "<capture>",
    capture.content,
    "</capture>",
    "",
    "Read 10-me/rules.md and 90-system/todo-fields.md before acting. Use the home tools.",
    "- For a task, add a clear title, a one-line gist and a description with the full context. For a link, use the page title or 'Read this page: <link>' if it cannot be read. Keep the URL, summarize the readable page, and search Memory for a related note to reference. Pick the closest built-in cover art as a fallback.",
    "- Add checklist steps only when useful and set repeat only when the task really recurs. Set due_at or remind_at only if the owner gave a time.",
    "- A video, reel, podcast, article or PDF the owner wants to learn from → `library_add` with the link(s).",
    "- A fact about the owner, a person or a project → write it into the right vault file (10-me/, 20-brain/projects/) as ❓ unless the owner stated it clearly.",
    "- Several things in one capture → do each.",
    "- Before adding a to-do, check `todo_list` with a short `q` so you don't create a duplicate.",
    `Finally call \`capture_mark\` with id ${capture.id}, status "processed" (or "dismissed" if it is empty or noise), and a one-line note saying what you did, e.g. "To-do added: Read the pricing doc".`,
    "Do not ask questions; make the best reasonable choice. Reply with that one line only.",
  ].join("\n");
}

export class CaptureWorker {
  private timer: NodeJS.Timeout | null = null;
  private draining: Promise<void> | null = null;
  private stopped = false;
  private requested = false;
  private readonly attempts = new Map<string, number>();

  constructor(private readonly deps: CaptureWorkerDeps) {}

  start(): void {
    this.stopped = false;
    this.timer = setInterval(() => this.kick(), this.deps.pollMs ?? POLL_MS);
    this.kick();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  kick(): void {
    if (this.stopped) return;
    this.requested = true;
    this.draining ??= this.drainRequested()
      .catch((error) => this.deps.logger.error("Capture worker failed", error))
      .finally(() => (this.draining = null));
  }

  idle(): Promise<void> {
    return this.draining ?? Promise.resolve();
  }

  private async drainRequested(): Promise<void> {
    while (this.requested && !this.stopped) {
      this.requested = false;
      await this.drain();
    }
  }

  private async drain(): Promise<void> {
    // Oldest first.
    const pending = listCaptures(this.deps.db, "new")
      .filter((c) => (this.attempts.get(c.id) ?? 0) < MAX_ATTEMPTS)
      .reverse();
    if (pending.length === 0) return;
    if (!(await this.deps.api.health())) return;
    await ensureHomeMcp(this.deps.api, this.deps.logger);
    for (const capture of pending) {
      if (this.stopped) return;
      if (getCapture(this.deps.db, capture.id).status === "new") await this.process(capture);
    }
  }

  private async process(capture: Capture): Promise<void> {
    const { db, api, events, logger } = this.deps;
    const attempt = (this.attempts.get(capture.id) ?? 0) + 1;
    this.attempts.set(capture.id, attempt);
    const settings: Settings = getSettings(db);
    const now = describeNow(new Date(), settings.timezone);
    const prompt = capturePrompt(capture, `Now: ${now.local} (${now.timezone}).`);
    const system = [ownerInstruction(settings), this.deps.readRules?.()].filter(Boolean).join("\n");
    let reply = "";
    let session: string | undefined;
    try {
      session = (await api.createSession(`Capture: ${capture.content.slice(0, 60)}`)).id;
      const ask = async (model: string, text = prompt) => {
        const message = await runPrompt({ api, events, sessionID: session!, agent: "brain", model, system, parts: [{ type: "text", text }], timeoutMs: TIMEOUT_MS });
        reply = replyText(message).trim();
      };
      try {
        await ask(settings["models.brain"]);
      } catch (error) {
        if (getCapture(db, capture.id).status !== "new") return;
        logger.warn(`Capture ${capture.id}: ${errorMessage(error)}; trying the fallback model`);
        await ask(settings["models.fallback"], "An earlier attempt failed. Check what it already did before repeating any action.\n\n" + prompt);
      }
      const after = getCapture(db, capture.id);
      if (after.status === "new") {
        // The agent acted but forgot to mark it: record its reply so the owner sees what happened.
        updateCapture(db, capture.id, { status: "processed", note: reply.slice(0, 300) || "Processed" });
      }
      logger.info(`Capture ${capture.id}: ${getCapture(db, capture.id).note}`);
    } catch (error) {
      const message = errorMessage(error);
      logger.warn(`Capture ${capture.id} failed (attempt ${attempt}): ${message}`);
      if (attempt >= MAX_ATTEMPTS) updateCapture(db, capture.id, { note: `Brain couldn't process this: ${message.slice(0, 200)}` });
    } finally {
      if (session) await api.deleteSession(session).catch(() => {});
    }
  }
}
