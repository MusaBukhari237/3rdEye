import type { Todo } from "@thirdeye/contract";
import type { NoticesService } from "../context.js";
import type { Db } from "../db/index.js";
import type { Logger } from "../log.js";
import { getTimeZone } from "../repo/settings.js";
import { markReminded, pendingReminders, rollMissedTodos } from "../repo/todos.js";
import type { PushPayload } from "./push.js";

export const REMINDER_INTERVAL_MS = 30_000;

export function reminderPayload(todo: Todo, timeZone: string): PushPayload {
  const due = todo.due_at
    ? `Due ${new Intl.DateTimeFormat("en-GB", { timeZone, dateStyle: "medium", timeStyle: "short" }).format(new Date(todo.due_at))}`
    : "";
  const description = todo.description.length > 200 ? `${todo.description.slice(0, 199)}…` : todo.description;
  return {
    title: todo.title,
    body: [due, description].filter(Boolean).join("\n"),
    url: `/todos?id=${todo.id}`,
    tag: `todo-${todo.id}`,
    todo_id: todo.id,
  };
}

export class ReminderScheduler {
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(
    private readonly deps: {
      db: Db;
      notices: NoticesService;
      logger: Logger;
      intervalMs?: number;
    },
  ) {}

  start(): void {
    if (this.timer) return;
    const run = () =>
      void this.tick().catch((error) => this.deps.logger.error("Reminder check failed", error));
    this.timer = setInterval(run, this.deps.intervalMs ?? REMINDER_INTERVAL_MS);
    run();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick(now = new Date()): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const { db, notices } = this.deps;
      const zone = getTimeZone(db);
      rollMissedTodos(db, zone, now);
      for (const todo of pendingReminders(db, now)) {
        const { title, body, url } = reminderPayload(todo, zone);
        notices.send({ kind: "reminder", title, body, href: url });
        markReminded(db, todo, now);
      }
    } finally {
      this.busy = false;
    }
  }
}
