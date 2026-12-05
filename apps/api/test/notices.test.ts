import { describe, expect, it, vi } from "vitest";
import { Notices } from "../src/notices/service.js";
import { ReminderScheduler } from "../src/reminders/scheduler.js";
import { listSubscriptions, saveSubscription } from "../src/repo/push.js";
import { getSettings, saveSettings } from "../src/repo/settings.js";
import { testApp } from "./helpers.js";

describe("notices", () => {
  it("respects local quiet hours, lets reminders through, and expires foreground presence", async () => {
    const { ctx, db, live } = testApp();
    let now = new Date("2026-01-02T07:00:00Z");
    const send = vi.fn(async () => "gone" as const);
    const service = new Notices(ctx, { send }, () => now);
    saveSettings(db, { timezone: "America/Los_Angeles",
      notices: { ...getSettings(db).notices, quiet_hours: { from: "22:00", to: "06:00" } } });
    saveSubscription(db, { endpoint: "https://example.test/push", auth: "test", p256dh: "test" });
    const fields = { title: "Check the meter", body: "", href: "/todos?id=abc" };
    service.send({ kind: "heartbeat", ...fields });
    expect(live).toEqual([]);
    service.presence(true);
    service.send({ kind: "reminder", ...fields });
    expect(live.at(-1)).toMatchObject({ places: { app: true, push: false, desktop: false } });
    expect(service.list()).toEqual([]);
    now = new Date(now.getTime() + 76_000);
    service.send({ kind: "reminder", ...fields });
    await service.stop();
    expect(send).toHaveBeenCalledOnce();
    expect(listSubscriptions(db)).toEqual([]);
    const [notice] = service.list();
    expect(notice).toMatchObject({ kind: "reminder", ...fields });
    expect(service.list(notice!.id)).toEqual([]);
    now = new Date(now.getTime() + 86_400_000);
    expect(service.list()).toEqual([]);
  });

  it("delivers a due reminder once and preserves the old poll route", async () => {
    const { ctx, db, request, live } = testApp({ config: { vapid: null } });
    const { body: todo } = await request("POST", "/todos", { title: "Take readings", remind_at: "2020-01-01" });
    const scheduler = new ReminderScheduler({ db, notices: ctx.notices, logger: ctx.logger });
    await scheduler.tick();
    await scheduler.tick();
    expect(live.filter((e) => e.type === "notice")).toHaveLength(1);
    expect((await request("GET", "/notices")).body).toEqual([expect.objectContaining({ href: `/todos?id=${todo.id}` })]);
    expect((await request("GET", "/reminders/due")).body).toEqual([expect.objectContaining({ id: todo.id })]);
    expect((await request("POST", "/presence", { open: "yes" })).status).toBe(400);
    expect((await request("GET", "/notices?after=wrong")).status).toBe(400);
  });

  it("retries a temporary push failure without repeating the app notice", async () => {
    const { ctx, db, request, live } = testApp();
    const { body: todo } = await request("POST", "/todos", { title: "Read the meter", remind_at: "2020-01-01" });
    const send = vi.fn().mockResolvedValueOnce("failed").mockResolvedValueOnce("ok");
    saveSubscription(db, { endpoint: "https://example.test/push", auth: "test", p256dh: "test" });
    vi.useFakeTimers();
    const service = new Notices(ctx, { send });
    try {
      service.send({ kind: "reminder", title: todo.title, body: "", href: `/todos?id=${todo.id}` });
      await vi.advanceTimersByTimeAsync(31_000);
      expect(send).toHaveBeenCalledTimes(2);
      expect(live.filter((event) => event.type === "notice")).toHaveLength(1);
    } finally {
      await service.stop();
      vi.useRealTimers();
    }
  });
});
