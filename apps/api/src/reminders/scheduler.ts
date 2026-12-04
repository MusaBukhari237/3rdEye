import type { Todo } from "@thirdeye/contract";
import type { Db } from "../db/index.js";
import type { Logger } from "../log.js";
import { deleteSubscription, listSubscriptions } from "../repo/push.js";
import { getTimeZone } from "../repo/settings.js";
import { markReminded, pendingReminders, rollMissedTodos } from "../repo/todos.js";
import type { PushPayload, PushSender } from "./push.js";

export const REMINDER_INTERVAL_MS = 30_000;
/** Keep retrying a reminder that could not be delivered anywhere for this long, then give up. */
const RETRY_FOR_MS = 60 * 60_000;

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
      /** null when Web Push is not configured: reminders are still marked for the desktop poller. */
      push: PushSender | null;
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
    if (this.busy) return; // a slow push service must not cause double sends
    this.busy = true;
    try {
      const { db, push } = this.deps;
      rollMissedTodos(db, getTimeZone(db), now);
      for (const todo of pendingReminders(db, now)) {
        const subscriptions = push ? listSubscriptions(db) : [];
        let delivered = 0;
        let failed = 0;
        if (push && subscriptions.length) {
          const payload = reminderPayload(todo, getTimeZone(db));
          await Promise.all(
            subscriptions.map(async (subscription) => {
              const result = await push.send(subscription, payload);
              if (result === "gone") deleteSubscription(db, subscription.endpoint);
              else if (result === "ok") delivered++;
              else failed++;
            }),
          );
        }
        const overdueBy = now.getTime() - Date.parse(todo.remind_at!);
        if (delivered === 0 && failed > 0 && overdueBy < RETRY_FOR_MS) continue;
        markReminded(db, todo, now);
      }
    } finally {
      this.busy = false;
    }
  }
}
