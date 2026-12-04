import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import webpush from "web-push";
import { openDatabase, type Db } from "../src/db/index.js";
import { silentLogger } from "../src/log.js";
import { createPushSender } from "../src/reminders/push.js";
import { REMINDER_INTERVAL_MS, ReminderScheduler } from "../src/reminders/scheduler.js";
import { listSubscriptions, saveSubscription } from "../src/repo/push.js";
import { createTodo, getTodo, updateTodo } from "../src/repo/todos.js";

vi.mock("web-push", () => ({ default: { sendNotification: vi.fn() } }));

const send = vi.mocked(webpush.sendNotification);
const vapid = { publicKey: "pub", privateKey: "priv", subject: "mailto:test@example.com" };
const ZONE = "Asia/Karachi";

let db: Db;
let scheduler: ReminderScheduler;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-01T09:00:00Z"));
  send.mockReset();
  send.mockResolvedValue({ statusCode: 201, body: "", headers: {} });
  db = openDatabase(":memory:");
  scheduler = new ReminderScheduler({ db, push: createPushSender(vapid, silentLogger), logger: silentLogger });
});
afterEach(() => {
  scheduler.stop();
  vi.useRealTimers();
});

const subscribe = (name: string) =>
  saveSubscription(db, { endpoint: `https://push.example/${name}`, p256dh: "p", auth: "a" });
const todo = (title: string, remind_at: string) => createTodo(db, { title, remind_at }, ZONE);
const sentTitles = () => send.mock.calls.map((call) => JSON.parse(call[1] as string).title);

describe("reminder scheduler", () => {
  it("checks every 30 seconds and sends each reminder once to every subscription", async () => {
    subscribe("phone");
    subscribe("laptop");
    const item = todo("Pay rent", "2026-12-01T09:00:20Z");
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(send).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(REMINDER_INTERVAL_MS);
    expect(send).toHaveBeenCalledTimes(2);
    expect(getTodo(db, item.id).reminded_at).toBe("2026-12-01T09:00:30.000Z");

    const [subscription, payload, options] = send.mock.calls[0]!;
    expect(subscription).toEqual({ endpoint: "https://push.example/phone", keys: { p256dh: "p", auth: "a" } });
    expect(JSON.parse(payload as string)).toEqual({
      title: "Pay rent",
      body: "",
      url: `/todos?id=${item.id}`,
      tag: `todo-${item.id}`,
      todo_id: item.id,
    });
    expect(options).toMatchObject({ vapidDetails: vapid });

    await vi.advanceTimersByTimeAsync(REMINDER_INTERVAL_MS * 5);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("ignores future reminders and finished todos", async () => {
    subscribe("phone");
    todo("later", "2026-12-02T09:00:00Z");
    const finished = todo("finished", "2026-12-01T08:00:00Z");
    updateTodo(db, finished.id, { status: "done" }, ZONE);
    await scheduler.tick();
    expect(send).not.toHaveBeenCalled();
  });

  it("fires again after the reminder is moved", async () => {
    subscribe("phone");
    const item = todo("water plants", "2026-12-01T08:00:00Z");
    await scheduler.tick();
    updateTodo(db, item.id, { remind_at: "2026-12-01T09:10:00Z" }, ZONE);
    vi.setSystemTime(new Date("2026-12-01T09:11:00Z"));
    await scheduler.tick();
    expect(sentTitles()).toEqual(["water plants", "water plants"]);
  });

  it.each([404, 410])("removes a subscription that answers %i", async (statusCode) => {
    subscribe("dead");
    subscribe("alive");
    send.mockImplementation(async (subscription) => {
      if (subscription.endpoint.endsWith("dead")) throw Object.assign(new Error("gone"), { statusCode });
      return { statusCode: 201, body: "", headers: {} };
    });
    const item = todo("x", "2026-12-01T08:59:00Z");
    await scheduler.tick();
    expect(listSubscriptions(db).map((s) => s.endpoint)).toEqual(["https://push.example/alive"]);
    expect(getTodo(db, item.id).reminded_at).not.toBeNull();
  });

  it("retries while nothing could be delivered, and gives up after an hour", async () => {
    subscribe("phone");
    send.mockRejectedValue(Object.assign(new Error("server error"), { statusCode: 500 }));
    const item = todo("x", "2026-12-01T09:00:00Z");
    await scheduler.tick();
    expect(getTodo(db, item.id).reminded_at).toBeNull();
    expect(listSubscriptions(db)).toHaveLength(1);

    send.mockResolvedValueOnce({ statusCode: 201, body: "", headers: {} });
    await scheduler.tick();
    expect(getTodo(db, item.id).reminded_at).not.toBeNull();

    const other = todo("y", "2026-12-01T09:00:00Z");
    vi.setSystemTime(new Date("2026-12-01T10:00:01Z"));
    await scheduler.tick();
    expect(getTodo(db, other.id).reminded_at).not.toBeNull();
  });

  it("marks reminders when there is nobody to push to, for the desktop poller", async () => {
    const item = todo("x", "2026-12-01T08:00:00Z");
    await scheduler.tick();
    expect(getTodo(db, item.id).reminded_at).not.toBeNull();

    const noPush = new ReminderScheduler({ db, push: null, logger: silentLogger });
    subscribe("phone");
    const other = todo("y", "2026-12-01T08:00:00Z");
    await noPush.tick();
    expect(getTodo(db, other.id).reminded_at).not.toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it("does not run two checks at once", async () => {
    subscribe("phone");
    todo("slow", "2026-12-01T08:00:00Z");
    let release!: () => void;
    send.mockImplementation(
      () => new Promise((resolve) => (release = () => resolve({ statusCode: 201, body: "", headers: {} }))),
    );
    scheduler.start();
    await vi.advanceTimersByTimeAsync(REMINDER_INTERVAL_MS * 3);
    expect(send).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(0);
  });

  it("keeps a reminder rescheduled during sending", async () => {
    subscribe("phone");
    const item = todo("x", "2026-12-01T08:00:00Z");
    send.mockImplementation(async () => {
      updateTodo(db, item.id, { remind_at: "2026-12-01T12:00:00Z" }, ZONE);
      return { statusCode: 201, body: "", headers: {} };
    });
    await scheduler.tick();
    expect(getTodo(db, item.id)).toMatchObject({ remind_at: "2026-12-01T12:00:00.000Z", reminded_at: null });
  });
});
