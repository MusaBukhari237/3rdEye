import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "../src/db/index.js";
import { MIGRATIONS } from "../src/db/migrations.js";
import { listSubscriptions } from "../src/repo/push.js";
import { getSettings, saveSettings } from "../src/repo/settings.js";
import { API_TOKEN, MCP_TOKEN, testApp } from "./helpers.js";

let ctx: ReturnType<typeof testApp>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // Tuesday 1 December 2026, 14:00 in Karachi (UTC+5).
  vi.setSystemTime(new Date("2026-12-01T09:00:00Z"));
  ctx = testApp();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("database", () => {
  it("creates the schema and seeds the default settings once", () => {
    const db = openDatabase(":memory:");
    expect(getSettings(db)).toMatchObject({
      "owner.name": "", "auto.captures": true, "heartbeat.slots": [{ time: "09:00", off: [] }, { time: "18:00", off: [] }],
    });
    expect(db.pragma("user_version", { simple: true })).toBe(MIGRATIONS.length);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all();
    expect(tables).toEqual(
      expect.arrayContaining(["todos", "captures", "settings", "push_subscriptions", "activity", "files", "heartbeat_runs", "heartbeat_steps", "chats", "connections", "tools"]),
    );
  });

  it("keeps data and chosen settings across a reopen", async () => {
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const dir = mkdtempSync(path.join(tmpdir(), "thirdeye-db-"));
    const file = path.join(dir, "nested", "home.db");
    const first = openDatabase(file);
    saveSettings(first, { timezone: "Europe/London" });
    first.close();
    const second = openDatabase(file);
    expect(getSettings(second).timezone).toBe("Europe/London");
    second.close();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("authentication", () => {
  const protectedRoutes: [string, string][] = [
    ["GET", "/todos"],
    ["POST", "/todos"],
    ["PATCH", "/todos/x"],
    ["DELETE", "/todos/x"],
    ["GET", "/today"],
    ["GET", "/settings"],
    ["PUT", "/settings"],
    ["GET", "/push/vapid-public-key"],
    ["POST", "/push/subscribe"],
    ["GET", "/reminders/due"],
    ["GET", "/events"],
    ["GET", "/nope"],
  ];

  it.each(protectedRoutes)("rejects %s %s without the API token", async (method, url) => {
    for (const token of [null, "wrong-token-wrong-token", MCP_TOKEN, `${API_TOKEN}x`, API_TOKEN.slice(0, -1)]) {
      const res = await ctx.request(method, url, undefined, token);
      expect(res.status, `${token}`).toBe(401);
    }
  });

  it("rejects a token sent without the Bearer scheme", async () => {
    const res = await ctx.app.request("/todos", { headers: { authorization: API_TOKEN } });
    expect(res.status).toBe(401);
  });

  it("leaves /health open", async () => {
    expect(await ctx.request("GET", "/health", undefined, null)).toEqual({ status: 200, body: { ok: true } });
  });

  it("answers 404 for unknown routes once authenticated", async () => {
    expect((await ctx.request("GET", "/nope")).status).toBe(404);
  });
});

describe("todos", () => {
  it("creates, lists, updates and deletes", async () => {
    const created = await ctx.request("POST", "/todos", {
      title: "  Send invoice  ",
      description: "To Ali, from the March email",
      project: "Work",
      priority: 2,
    });
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({
      title: "Send invoice",
      status: "open",
      priority: 2,
      source: "me",
      due_at: null,
      remind_at: null,
      reminded_at: null,
      done_at: null,
      created_at: "2026-12-01T09:00:00.000Z",
    });
    expect(created.body.id).toMatch(/^[0-9A-Z]{26}$/);
    const id = created.body.id as string;

    expect((await ctx.request("GET", "/todos")).body).toHaveLength(1);
    expect((await ctx.request("GET", "/todos?q=march")).body).toHaveLength(1);
    expect((await ctx.request("GET", "/todos?q=invoice&project=Work")).body).toHaveLength(1);
    expect((await ctx.request("GET", "/todos?project=Home")).body).toHaveLength(0);
    expect((await ctx.request("GET", "/todos?q=%25")).body).toHaveLength(0); // "%" is literal

    vi.setSystemTime(new Date("2026-12-01T10:00:00Z"));
    const done = await ctx.request("PATCH", `/todos/${id}`, { status: "done" });
    expect(done.body).toMatchObject({ status: "done", done_at: "2026-12-01T10:00:00.000Z" });
    expect((await ctx.request("GET", "/todos")).body).toHaveLength(0);
    expect((await ctx.request("GET", "/todos?status=done")).body).toHaveLength(1);
    expect((await ctx.request("GET", "/todos?status=all")).body).toHaveLength(1);

    const reopened = await ctx.request("PATCH", `/todos/${id}`, { status: "open", title: "Send the invoice" });
    expect(reopened.body).toMatchObject({ status: "open", done_at: null, title: "Send the invoice" });

    expect((await ctx.request("DELETE", `/todos/${id}`)).body).toEqual({ ok: true });
    expect((await ctx.request("DELETE", `/todos/${id}`)).status).toBe(404);
    expect((await ctx.request("PATCH", `/todos/${id}`, { title: "x" })).status).toBe(404);
  });

  it("reads dates without an offset in the user's timezone and stores UTC", async () => {
    const res = await ctx.request("POST", "/todos", {
      title: "Call bank",
      due_at: "2026-12-05",
      remind_at: "2026-12-04T10:30",
    });
    expect(res.body.due_at).toBe("2026-12-05T18:59:59.000Z");
    expect(res.body.remind_at).toBe("2026-12-04T05:30:00.000Z");
    const exact = await ctx.request("PATCH", `/todos/${res.body.id}`, { due_at: "2026-12-05T10:00:00+02:00" });
    expect(exact.body.due_at).toBe("2026-12-05T08:00:00.000Z");
    const cleared = await ctx.request("PATCH", `/todos/${res.body.id}`, { due_at: null, remind_at: "" });
    expect(cleared.body).toMatchObject({ due_at: null, remind_at: null });
  });

  it("re-arms a reminder only when its time changes", async () => {
    const { body } = await ctx.request("POST", "/todos", { title: "x", remind_at: "2026-12-01T08:00:00Z" });
    await ctx.request("PATCH", `/todos/${body.id}`, { reminded_at: "2026-12-01T08:00:30Z" });
    // A client sending the whole todo back keeps the reminder marked as sent.
    const same = await ctx.request("PATCH", `/todos/${body.id}`, {
      ...body,
      reminded_at: "2026-12-01T08:00:30.000Z",
      title: "y",
    });
    expect(same.body.reminded_at).toBe("2026-12-01T08:00:30.000Z");
    const moved = await ctx.request("PATCH", `/todos/${body.id}`, { remind_at: "2026-12-02T08:00:00Z" });
    expect(moved.body.reminded_at).toBeNull();
  });

  it("rejects bad input", async () => {
    const cases: unknown[] = [
      {},
      { title: "   " },
      { title: "x", priority: 4 },
      { title: "x", priority: "high" },
      { title: "x", due_at: "tomorrow" },
      { title: "x", due_at: "2026-02-30" },
      { title: "x", source: "someone" },
      "{not json",
    ];
    for (const body of cases) {
      const res = await ctx.request("POST", "/todos", body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error).toBeTruthy();
    }
    expect((await ctx.request("GET", "/todos?status=maybe")).status).toBe(400);
  });

  it("refuses an oversized body", async () => {
    const res = await ctx.request("POST", "/todos", { title: "x", description: "a".repeat(3_000_000) });
    expect(res.status).toBe(413);
  });
});

describe("today", () => {
  it("splits overdue, today and upcoming reminders by the local day", async () => {
    const add = async (title: string, extra: object) =>
      (await ctx.request("POST", "/todos", { title, ...extra })).body;
    // Local day runs from 30 Nov 19:00Z to 1 Dec 19:00Z.
    await add("yesterday", { due_at: "2026-11-30T18:59:00Z" });
    await add("just after local midnight", { due_at: "2026-11-30T19:00:00Z" });
    await add("tonight", { due_at: "2026-12-01", priority: 3 });
    await add("tomorrow", { due_at: "2026-12-01T19:00:00Z" });
    await add("remind soon", { remind_at: "2026-12-03T09:00:00Z" });
    await add("remind far", { remind_at: "2026-12-30T09:00:00Z" });
    await add("remind past", { remind_at: "2026-12-01T08:00:00Z" });
    const done = await add("done and overdue", { due_at: "2026-11-01" });
    await ctx.request("PATCH", `/todos/${done.id}`, { status: "done" });
    await ctx.request("POST", "/captures", { content: "a thought" });

    const { body } = await ctx.request("GET", "/today");
    expect(body.overdue.map((t: any) => t.title)).toEqual(["yesterday"]);
    expect(body.today.map((t: any) => t.title)).toEqual(["tonight", "just after local midnight"]);
    expect(body.upcoming_reminders.map((t: any) => t.title)).toEqual(["remind soon"]);
    expect(body.new_captures).toBe(1);
  });

  it("follows the timezone setting", async () => {
    await ctx.request("POST", "/todos", { title: "late", due_at: "2026-11-30T23:00:00Z" });
    expect((await ctx.request("GET", "/today")).body.today).toHaveLength(1);
    await ctx.request("PUT", "/settings", { timezone: "UTC" });
    const { body } = await ctx.request("GET", "/today");
    expect(body.today).toHaveLength(0);
    expect(body.overdue).toHaveLength(1);
  });
});

describe("reminders/due", () => {
  it("lists due reminders, including ones sent in the last 15 minutes", async () => {
    const add = async (title: string, remind_at: string) =>
      (await ctx.request("POST", "/todos", { title, remind_at })).body;
    await add("unsent", "2026-12-01T08:00:00Z");
    const justSent = await add("just sent", "2026-12-01T08:50:00Z");
    const longSent = await add("long sent", "2026-12-01T07:00:00Z");
    await add("future", "2026-12-01T10:00:00Z");
    await ctx.request("PATCH", `/todos/${justSent.id}`, { reminded_at: "2026-12-01T08:50:30Z" });
    await ctx.request("PATCH", `/todos/${longSent.id}`, { reminded_at: "2026-12-01T07:00:30Z" });
    const { body } = await ctx.request("GET", "/reminders/due");
    expect(body.map((t: any) => t.title)).toEqual(["unsent", "just sent"]);
  });
});

describe("settings", () => {
  it("reads, updates partially and keeps unknown keys", async () => {
    const res = await ctx.request("PUT", "/settings", { "models.chat": "openrouter/openai/gpt-6.2-sol", theme: "dark" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      "models.chat": "openrouter/openai/gpt-6.2-sol",
      theme: "dark",
    });
    expect((await ctx.request("GET", "/settings")).body.theme).toBe("dark");
  });

  it("validates the known keys and saves nothing on error", async () => {
    const bad = [
      { "models.chat": "no-slash" },
      { "auto.images": "magic" },
      { timezone: "Mars/Olympus" },
      { theme: "dark", "models.work": null },
    ];
    for (const body of bad) expect((await ctx.request("PUT", "/settings", body)).status, JSON.stringify(body)).toBe(400);
    expect((await ctx.request("GET", "/settings")).body).not.toHaveProperty("theme");
    expect((await ctx.request("PUT", "/settings", [1, 2])).status).toBe(400);
  });
});

describe("push", () => {
  it("returns the public key and stores each subscription once", async () => {
    expect((await ctx.request("GET", "/push/vapid-public-key")).body).toEqual({ key: "public-key" });
    const sub = { endpoint: "https://push.example/abc", expirationTime: null, keys: { p256dh: "p", auth: "a" } };
    expect((await ctx.request("POST", "/push/subscribe", sub)).body).toEqual({ ok: true });
    await ctx.request("POST", "/push/subscribe", { ...sub, keys: { p256dh: "p2", auth: "a2" } });
    expect(listSubscriptions(ctx.db)).toMatchObject([{ endpoint: sub.endpoint, p256dh: "p2", auth: "a2" }]);
    expect((await ctx.request("POST", "/push/subscribe", { ...sub, endpoint: "http://x" })).status).toBe(400);
    expect((await ctx.request("POST", "/push/subscribe", { endpoint: sub.endpoint })).status).toBe(400);
  });

  it("says when Web Push is not configured", async () => {
    const bare = testApp({ config: { vapid: null } });
    expect((await bare.request("GET", "/push/vapid-public-key")).status).toBe(503);
  });
});

