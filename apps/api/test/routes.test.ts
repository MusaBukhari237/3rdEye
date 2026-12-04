import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "../src/db/index.js";
import { MIGRATIONS } from "../src/db/migrations.js";
import { updateLibraryItem } from "../src/repo/library.js";
import { listSubscriptions } from "../src/repo/push.js";
import { getSettings, saveSettings } from "../src/repo/settings.js";
import { API_TOKEN, MCP_TOKEN, testConfig, testContext } from "./helpers.js";

let ctx: ReturnType<typeof testContext>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // Tuesday 1 December 2026, 14:00 in Karachi (UTC+5).
  vi.setSystemTime(new Date("2026-12-01T09:00:00Z"));
  ctx = testContext();
});
afterEach(() => {
  vi.useRealTimers();
  ctx.providers.stop();
});

describe("database", () => {
  it("creates the schema and seeds the default settings once", () => {
    const db = openDatabase(":memory:");
    expect(getSettings(db)).toMatchObject({
      "models.brain": "openai/gpt-6.1-terra",
      "models.hq": "openai/gpt-6.2-sol",
      "models.library": "openai/gpt-6-luna",
      "models.media": "google/gemini-4-hydrogen",
      "models.media_api": "gemini-3.5-flash-lite",
      "models.fallback": "openrouter/openai/gpt-6-luna",
      "media.route": "antigravity",
      timezone: "Asia/Karachi",
      "instagram.cookies": "",
    });
    expect(db.pragma("user_version", { simple: true })).toBe(MIGRATIONS.length);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all();
    expect(tables).toEqual(
      expect.arrayContaining(["todos", "captures", "library_items", "settings", "push_subscriptions", "chat_sessions", "activity", "files", "heartbeat_runs", "heartbeat_findings", "signals"]),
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
    ["GET", "/captures"],
    ["GET", "/library"],
    ["GET", "/library/tree"],
    ["GET", "/settings"],
    ["PUT", "/settings"],
    ["GET", "/push/vapid-public-key"],
    ["POST", "/push/subscribe"],
    ["GET", "/reminders/due"],
    ["GET", "/providers"],
    ["POST", "/providers/openai/oauth/start"],
    ["PUT", "/providers/openai/key"],
    ["DELETE", "/providers/openai/auth"],
    ["GET", "/chat/sessions"],
    ["POST", "/chat/sessions"],
    ["GET", "/chat/events"],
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

  it("leaves /health open and reports OpenCode", async () => {
    expect(await ctx.request("GET", "/health", undefined, null)).toEqual({
      status: 200,
      body: { ok: true, opencode: true },
    });
    ctx.api.healthy = false;
    expect((await ctx.request("GET", "/health", undefined, null)).body).toEqual({ ok: true, opencode: false });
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
    await ctx.request("POST", "/captures", { kind: "text", content: "a thought" });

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

describe("captures", () => {
  it("creates, filters and processes", async () => {
    const created = await ctx.request("POST", "/captures", { kind: "link", content: "https://example.com" });
    expect(created.body).toMatchObject({ kind: "link", status: "new", note: "", processed_at: null });
    await ctx.request("POST", "/captures", { kind: "text", content: "second" });

    const processed = await ctx.request("PATCH", `/captures/${created.body.id}`, {
      status: "processed",
      note: "added to library",
    });
    expect(processed.body).toMatchObject({
      status: "processed",
      note: "added to library",
      processed_at: "2026-12-01T09:00:00.000Z",
    });
    expect((await ctx.request("GET", "/captures?status=new")).body).toHaveLength(1);
    expect((await ctx.request("GET", "/captures")).body).toHaveLength(2);
    const reset = await ctx.request("PATCH", `/captures/${created.body.id}`, { status: "new" });
    expect(reset.body.processed_at).toBeNull();

    expect((await ctx.request("POST", "/captures", { kind: "voice", content: "x" })).status).toBe(400);
    expect((await ctx.request("PATCH", "/captures/missing", { status: "dismissed" })).status).toBe(404);
  });
});

describe("library", () => {
  it("queues links with their platform and wakes the worker", async () => {
    const res = await ctx.request("POST", "/library", {
      urls: [
        "https://youtu.be/abc",
        "https://www.instagram.com/reel/xyz/",
        "https://vm.tiktok.com/abc/",
        "https://example.com/paper.PDF?x=1",
        "https://example.com/post",
        "https://vimeo.com/1",
        "https://youtu.be/abc",
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.map((i: any) => i.platform)).toEqual(["youtube", "instagram", "tiktok", "pdf", "web", "other"]);
    expect(res.body.every((i: any) => i.status === "queued")).toBe(true);
    expect(res.body[0]).not.toHaveProperty("attempts");
    expect(ctx.kicks()).toBe(1);
    expect((await ctx.request("GET", "/library?status=queued")).body).toHaveLength(6);
    expect((await ctx.request("GET", "/library?q=instagram")).body).toHaveLength(1);
  });

  it("does not queue the same link twice, but retries one that failed", async () => {
    const [first] = (await ctx.request("POST", "/library", { urls: ["https://example.com/a"] })).body;
    const [again] = (await ctx.request("POST", "/library", { urls: ["https://example.com/a"] })).body;
    expect(again.id).toBe(first.id);
    updateLibraryItem(ctx.db, first.id, { status: "failed", error: "boom" });
    const [requeued] = (await ctx.request("POST", "/library", { urls: ["https://example.com/a"] })).body;
    expect(requeued).toMatchObject({ id: first.id, status: "queued", error: "" });
    expect((await ctx.request("GET", "/library")).body).toHaveLength(1);
  });

  it("retries a failed item but not a running one", async () => {
    const [item] = (await ctx.request("POST", "/library", { urls: ["https://example.com/a"] })).body;
    updateLibraryItem(ctx.db, item.id, { status: "analyzing" });
    expect((await ctx.request("POST", `/library/${item.id}/retry`)).status).toBe(409);
    updateLibraryItem(ctx.db, item.id, { status: "failed", error: "boom" });
    const retried = await ctx.request("POST", `/library/${item.id}/retry`);
    expect(retried.body).toMatchObject({ status: "queued", error: "" });
    expect((await ctx.request("POST", "/library/missing/retry")).status).toBe(404);
  });

  it("rejects things that are not web links", async () => {
    for (const urls of [[], ["not a url"], ["file:///etc/passwd"], ["javascript:alert(1)"]]) {
      expect((await ctx.request("POST", "/library", { urls })).status, JSON.stringify(urls)).toBe(400);
    }
    expect((await ctx.request("GET", "/library")).body).toHaveLength(0);
  });

  it("builds the tree from filed items", async () => {
    const urls = [1, 2, 3, 4].map((n) => `https://example.com/${n}`);
    const items = (await ctx.request("POST", "/library", { urls })).body;
    const file = (index: number, department: string, category: string, topic: string, status = "done" as const) =>
      updateLibraryItem(ctx.db, items[index].id, { department, category, topic, status });
    file(0, "Business", "Advertising", "Meta Ads");
    file(1, "Business", "Advertising", "Google Ads");
    file(2, "Business", "Sales", "");
    file(3, "Health", "Sleep", "Naps");
    updateLibraryItem(ctx.db, items[3].id, { status: "failed" });
    expect((await ctx.request("GET", "/library/tree")).body).toEqual([
      {
        department: "Business",
        categories: [
          { category: "Advertising", topics: ["Google Ads", "Meta Ads"] },
          { category: "Sales", topics: [] },
        ],
      },
    ]);
  });
});

describe("settings", () => {
  it("reads, updates partially and keeps unknown keys", async () => {
    const res = await ctx.request("PUT", "/settings", { "models.hq": "openrouter/openai/gpt-6.2-sol", theme: "dark" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      "models.hq": "openrouter/openai/gpt-6.2-sol",
      "models.brain": "openai/gpt-6.1-terra",
      theme: "dark",
    });
    expect((await ctx.request("GET", "/settings")).body.theme).toBe("dark");
  });

  it("validates the known keys and saves nothing on error", async () => {
    const bad = [
      { "models.hq": "no-slash" },
      { "media.route": "magic" },
      { timezone: "Mars/Olympus" },
      { "instagram.cookies": 5 },
      { theme: "dark", "models.brain": null },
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
    const bare = testContext(testConfig({ vapid: null }));
    expect((await bare.request("GET", "/push/vapid-public-key")).status).toBe(503);
  });
});

describe("providers", () => {
  beforeEach(() => {
    const openai = { id: "openai", name: "OpenAI", models: { "gpt-6-luna": { id: "gpt-6-luna", name: "Luna" } } };
    const google = { id: "google", name: "Google", models: { g: { id: "g", name: "G" } } };
    const zed = { id: "zed", name: "Zed", models: { z: { id: "z", name: "Z" } } };
    ctx.api.providers = { all: [zed, google, openai], connected: ["openai"] };
    ctx.api.configured = [openai];
    ctx.api.methods = {
      google: [
        { type: "oauth", label: "OAuth with Google (Antigravity)", prompts: [] },
        { type: "api", label: "API key" },
      ],
    };
  });

  it("lists providers with models only for connected ones", async () => {
    const { body } = await ctx.request("GET", "/providers");
    expect(body.providers).toEqual([
      { id: "openai", name: "OpenAI", connected: true, models: [{ id: "gpt-6-luna", name: "Luna" }] },
      { id: "google", name: "Google", connected: false, models: [] },
      { id: "zed", name: "Zed", connected: false, models: [] },
    ]);
    expect(body.auth_methods.google).toEqual([
      { type: "oauth", label: "OAuth with Google (Antigravity)" },
      { type: "api", label: "API key" },
    ]);
    expect(body.auth_methods.zed).toEqual([{ type: "api", label: "API key" }]);
  });

  it("runs a sign-in, then reloads OpenCode", async () => {
    const start = await ctx.request("POST", "/providers/google/oauth/start", { method: 0 });
    expect(start.body).toEqual({ url: "https://login.example/x", method: "code", instructions: "Paste the code" });
    expect((await ctx.request("POST", "/providers/google/oauth/finish", { method: 0, code: "good" })).body).toEqual({
      ok: true,
    });
    expect(ctx.api.calls).toEqual(["authorize google 0", "callback google 0 good", "dispose"]);
    const failed = await ctx.request("POST", "/providers/google/oauth/finish", { method: 0, code: "bad" });
    expect(failed.status).toBe(400);
    expect(failed.body.error).toContain("ProviderAuthOauthCallbackFailed");
  });

  it("joins a second finish request to the one still waiting", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const callback = vi.spyOn(ctx.api, "oauthCallback").mockImplementation(() => gate);
    const both = Promise.all([
      ctx.providers.finishOAuth("openai", 1),
      ctx.providers.finishOAuth("openai", 1),
    ]);
    release();
    await both;
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it("sets and removes keys", async () => {
    await ctx.request("PUT", "/providers/openrouter/key", { key: "sk-test" });
    await ctx.request("DELETE", "/providers/openrouter/auth");
    expect(ctx.api.calls).toEqual(["setKey openrouter sk-test", "dispose", "removeAuth openrouter", "dispose"]);
    expect((await ctx.request("PUT", "/providers/openrouter/key", { key: "" })).status).toBe(400);
    expect((await ctx.request("DELETE", "/providers/bad%2Fid/auth")).status).toBe(400);
  });

  it("waits for running agents before reloading OpenCode", async () => {
    ctx.api.statuses = { ses_1: { type: "busy" } };
    await ctx.request("PUT", "/providers/openrouter/key", { key: "sk-test" });
    expect(ctx.api.calls).not.toContain("dispose");
    ctx.api.statuses = {};
    await vi.waitFor(() => expect(ctx.api.calls).toContain("dispose"));
  });
});

describe("chat routes", () => {
  it("creates a session, accepts a message with 202 and shows the history", async () => {
    const created = await ctx.request("POST", "/chat/sessions", { agent: "brain" });
    expect(created.status).toBe(200);
    const { id } = created.body;
    const sent = await ctx.request("POST", `/chat/sessions/${id}/messages`, { text: "hello" });
    expect(sent.status).toBe(202);
    await ctx.chat.idle(id);

    expect((await ctx.request("GET", `/chat/sessions/${id}/messages`)).body).toEqual([
      expect.objectContaining({ role: "user", text: "hello" }),
      expect.objectContaining({ role: "assistant", text: "ok" }),
    ]);
    expect((await ctx.request("GET", "/chat/sessions")).body).toEqual([
      { id, title: "New session", agent: "brain", updated: "2026-12-01T09:00:00.000Z" },
    ]);
    expect((await ctx.request("DELETE", `/chat/sessions/${id}`)).body).toEqual({ ok: true });
    expect((await ctx.request("GET", `/chat/sessions/${id}/messages`)).status).toBe(404);
    expect((await ctx.request("GET", "/chat/sessions")).body).toEqual([]);
  });

  it("hides sessions it did not create (such as library pipeline sessions)", async () => {
    await ctx.api.createSession("Library extract");
    expect((await ctx.request("GET", "/chat/sessions")).body).toEqual([]);
  });

  it("validates chat input", async () => {
    expect((await ctx.request("POST", "/chat/sessions", { agent: "root" })).status).toBe(400);
    const { id } = (await ctx.request("POST", "/chat/sessions", { agent: "hq" })).body;
    const url = `/chat/sessions/${id}/messages`;
    expect((await ctx.request("POST", url, { text: "  " })).status).toBe(400);
    expect(
      (await ctx.request("POST", url, { text: "x", files: [{ mime: "text/plain", url: "file:///etc/passwd" }] }))
        .status,
    ).toBe(400);
    expect((await ctx.request("POST", "/chat/sessions/unknown/messages", { text: "x" })).status).toBe(404);
  });

  it("allows large attachments on chat messages", async () => {
    const { id } = (await ctx.request("POST", "/chat/sessions", { agent: "hq" })).body;
    const url = `data:image/png;base64,${"A".repeat(5_000_000)}`;
    const res = await ctx.request("POST", `/chat/sessions/${id}/messages`, {
      text: "",
      files: [{ mime: "image/png", url }],
    });
    expect(res.status).toBe(202);
    await ctx.chat.idle(id);
    const history = (await ctx.request("GET", `/chat/sessions/${id}/messages`)).body;
    expect(history[0].parts).toEqual([{ type: "file", mime: "image/png" }]);
  });

  it("streams chat events as server-sent events with heartbeats", async () => {
    const response = await ctx.app.request("/chat/events", {
      headers: { authorization: `Bearer ${API_TOKEN}` },
    });
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let received = "";
    const readUntil = async (marker: string) => {
      while (!received.includes(marker)) {
        const { value, done } = await reader.read();
        if (done) throw new Error("stream ended");
        received += decoder.decode(value);
      }
    };
    await readUntil(": connected");
    ctx.events.emit({ session_id: "s1", type: "delta", text: "Hi\nthere" });
    await readUntil("data:");
    await readUntil(": ping");
    const line = received.split("\n").find((l) => l.startsWith("data:"))!;
    expect(JSON.parse(line.slice(5))).toEqual({ session_id: "s1", type: "delta", text: "Hi\nthere" });
    await reader.cancel();
  });
});
