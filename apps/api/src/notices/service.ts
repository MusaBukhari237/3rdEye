import type { Notice, NoticePlaces, NoticeSettings } from "@thirdeye/contract/live";
import { monotonicFactory } from "ulid";
import type { AppContext, NoticesService } from "../context.js";
import { errorMessage } from "../errors.js";
import { createPushSender, type PushSender } from "../reminders/push.js";
import { deleteSubscription, listSubscriptions } from "../repo/push.js";
import { getSettings } from "../repo/settings.js";
import { wallClock } from "../time.js";

const nextId = monotonicFactory();
type Input = Parameters<NoticesService["send"]>[0];
const DAY = 24 * 60 * 60_000;
const PRESENCE_TTL = 75_000;
const RETRY_INTERVAL = 30_000;
const RETRY_WINDOW = 60 * 60_000;

function quietAt(hours: NoticeSettings["quiet_hours"], now: Date, zone: string) {
  if (!hours || hours.from === hours.to) return false;
  const { hour, minute } = wallClock(now, zone);
  const time = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  return hours.from < hours.to ? time >= hours.from && time < hours.to : time >= hours.from || time < hours.to;
}

export class Notices implements NoticesService {
  private readonly desktop: Notice[] = [];
  private readonly openUntil = new Map<string, number>();
  private readonly deliveries = new Set<Promise<void>>();
  private readonly retries = new Set<NodeJS.Timeout>();
  private closed = false;
  private focusEnd?: NodeJS.Timeout;
  private readonly held: Input[] = [];

  constructor(
    private readonly ctx: AppContext,
    private readonly push: PushSender | null = ctx.config.vapid ? createPushSender(ctx.config.vapid, ctx.logger) : null,
    private readonly clock = () => new Date(),
  ) {}

  presence(open: boolean, client = "") {
    this.prune();
    if (open) this.openUntil.set(client, this.clock().getTime() + PRESENCE_TTL);
    else this.openUntil.delete(client);
  }

  list(after?: string): Notice[] {
    this.prune();
    if (!after) return [...this.desktop];
    if (/^[0-9A-HJKMNP-TV-Z]{26}$/.test(after)) return this.desktop.filter((notice) => notice.id > after);
    const time = Date.parse(after);
    return this.desktop.filter((notice) => Date.parse(notice.at) > time);
  }

  hold(milliseconds: number) {
    clearTimeout(this.focusEnd);
    this.focusEnd = undefined;
    if (this.closed) return;
    if (milliseconds > 0) {
      this.focusEnd = setTimeout(() => this.hold(0), milliseconds).unref();
    } else {
      for (const item of this.held.splice(0)) this.send(item);
    }
  }

  send(input: Input) {
    if (this.closed) return;
    if (this.focusEnd) {
      if (this.held.length < 250) this.held.push(input);
      return;
    }
    const now = this.clock();
    this.prune(now);
    const { notices, timezone } = getSettings(this.ctx.db);
    const places: NoticePlaces = { ...notices.kinds[input.kind] };
    if (input.kind !== "reminder" && quietAt(notices.quiet_hours, now, timezone)) return;
    if (notices.quiet_when_open && this.openUntil.size) {
      places.push = false;
      places.desktop = false;
    }
    if (!places.app && !places.desktop && !places.push) return;
    const notice: Notice = { ...input, id: nextId(now.getTime()), at: now.toISOString() };
    if (places.desktop) this.desktop.push(notice);
    this.ctx.live.emit({ type: "notice", notice, places });
    if (places.push) this.sendPush(notice);
  }

  async stop() {
    this.closed = true;
    clearTimeout(this.focusEnd);
    this.held.length = 0;
    for (const timer of this.retries) clearTimeout(timer);
    this.retries.clear();
    await Promise.all(this.deliveries);
  }

  private prune(now = this.clock()) {
    const time = now.getTime();
    for (const [client, until] of this.openUntil) if (until <= time) this.openUntil.delete(client);
    const first = this.desktop.findIndex((notice) => Date.parse(notice.at) > time - DAY);
    if (first !== 0) this.desktop.splice(0, first === -1 ? this.desktop.length : first);
  }

  private sendPush(notice: Notice) {
    if (this.closed || !this.push) return;
    const delivery = this.deliver(notice, this.push)
      .catch((error) => this.ctx.logger.warn(`Could not deliver a notification: ${errorMessage(error)}`))
      .finally(() => this.deliveries.delete(delivery));
    this.deliveries.add(delivery);
  }

  private async deliver(notice: Notice, push: PushSender) {
    const { db } = this.ctx;
    const todoId = notice.kind === "reminder" ? new URL(notice.href, "http://localhost").searchParams.get("id") : null;
    const outcomes = await Promise.all(listSubscriptions(db).map(async (subscription) => {
      const status = await push.send(subscription, {
        title: notice.title, body: notice.body, url: notice.href,
        tag: todoId ? `todo-${todoId}` : notice.id, todo_id: todoId ?? "",
      });
      if (status === "gone") deleteSubscription(db, subscription.endpoint);
      return status;
    }));
    if (this.closed || !todoId || !outcomes.includes("failed") || outcomes.includes("ok")
      || this.clock().getTime() - Date.parse(notice.at) >= RETRY_WINDOW) return;
    const timer = setTimeout(() => {
      this.retries.delete(timer);
      const now = this.clock();
      this.prune(now);
      const settings = getSettings(db).notices;
      const active = db.prepare("SELECT 1 FROM todos WHERE id = ? AND status = 'open' AND remind_at <= ?")
        .get(todoId, now.toISOString());
      if (active && settings.kinds.reminder.push && !(settings.quiet_when_open && this.openUntil.size)) this.sendPush(notice);
    }, RETRY_INTERVAL).unref();
    this.retries.add(timer);
  }
}
