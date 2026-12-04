// To-do, chat, library, account and security helpers.
import type { LibraryItem, Todo } from "@thirdeye/contract";
import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseChatEvent, reduceStream, toolLabel, visibleMessages } from "@/lib/chat";
import { browseTree } from "@/lib/library";
import { recentlyDue } from "@/lib/notifications";
import { checkPassword } from "@/lib/password";
import { accounts, modelGroups } from "@/lib/providers";
import { forward, targetUrl } from "@/lib/proxy";
import { createSessionToken, isPublicPath, safeNextPath, verifySessionToken } from "@/lib/session";
import { applyPatch, filterTodos, groupByProject, patchToday } from "@/lib/todos";

const todo = (id: string, extra: Partial<Todo> = {}): Todo => ({
  id,
  title: id,
  gist: "",
  stage: "todo",
  cover: "",
  steps: [],
  repeat: null,
  series_id: null,
  description: "",
  project: "",
  status: "open",
  priority: 0,
  due_at: null,
  remind_at: null,
  reminded_at: null,
  source: "me",
  created_at: "2026-11-01T00:00:00.000Z",
  updated_at: "2026-11-01T00:00:00.000Z",
  done_at: null,
  ...extra,
});

afterEach(() => vi.unstubAllEnvs());

describe("todos", () => {
  const list = [
    todo("later", { due_at: "2026-12-09T00:00:00.000Z", project: "Work" }),
    todo("soon", { due_at: "2026-12-02T00:00:00.000Z" }),
    todo("urgent", { priority: 3, project: "Home", description: "call the plumber" }),
    todo("finished", { status: "done", done_at: "2026-11-30T00:00:00.000Z" }),
  ];

  it("filters by status, text and project, and sorts by due date then priority", () => {
    expect(filterTodos(list, { status: "open", q: "", project: null }).map((t) => t.id)).toEqual(["soon", "later", "urgent"]);
    expect(filterTodos(list, { status: "all", q: "PLUMB", project: null }).map((t) => t.id)).toEqual(["urgent"]);
    expect(filterTodos(list, { status: "all", q: "", project: "" }).map((t) => t.id)).toEqual(["soon", "finished"]);
  });

  it("groups by project with the unnamed group last", () => {
    expect(groupByProject(list).map((g) => g.project)).toEqual(["Home", "Work", ""]);
  });

  it("sets and clears done_at like the API", () => {
    const done = applyPatch(list[0]!, { status: "done" }, "2026-12-01T00:00:00.000Z");
    expect(done.done_at).toBe("2026-12-01T00:00:00.000Z");
    expect(applyPatch(done, { status: "open" }).done_at).toBeNull();
  });

  it("removes done and deleted items from Today", () => {
    const today = { overdue: [list[1]!], today: [list[0]!], upcoming_reminders: [], new_captures: 0 };
    expect(patchToday(today, "soon", { status: "done" }).overdue).toEqual([]);
    expect(patchToday(today, "later", null).today).toEqual([]);
    expect(patchToday(today, "later", { title: "new" }).today[0]!.title).toBe("new");
  });

  it("catches up only on reminders from the last few minutes", () => {
    const now = Date.parse("2026-12-01T10:00:00.000Z");
    const due = recentlyDue(
      [
        todo("just", { remind_at: "2026-12-01T09:59:00.000Z", reminded_at: "2026-12-01T09:59:10.000Z" }),
        todo("old", { remind_at: "2026-12-01T08:00:00.000Z" }),
        todo("future", { remind_at: "2026-12-01T10:05:00.000Z" }),
        todo("done", { status: "done", remind_at: "2026-12-01T09:59:00.000Z" }),
      ],
      now,
    );
    expect(due.map((t) => t.id)).toEqual(["just"]);
  });
});

describe("chat stream", () => {
  const event = (type: "delta" | "done" | "error" | "tool", text?: string) => ({ session_id: "s", type, text });

  it("collects text and tools, and restarts after done", () => {
    let state = reduceStream(undefined, event("tool", "todo_add"));
    state = reduceStream(state, event("delta", "Hel"));
    state = reduceStream(state, event("delta", "lo"));
    state = reduceStream(state, event("done"));
    expect(state).toMatchObject({ text: "Hello", tools: ["todo_add"], pending: false, done: true });
    expect(reduceStream(state, event("delta", "Next")).text).toBe("Next");
  });

  it("keeps an error visible", () => {
    const failed = reduceStream(undefined, event("error", "model failed"));
    expect(reduceStream(failed, event("done")).error).toBe("model failed");
  });

  it("parses events, using the event name as a fallback", () => {
    expect(parseChatEvent('{"session_id":"s","type":"delta","text":"a"}')).toEqual(event("delta", "a"));
    expect(parseChatEvent('{"session_id":"s"}', "done")?.type).toBe("done");
    expect(parseChatEvent("not json")).toBeNull();
    expect(parseChatEvent('{"type":"delta"}')).toBeNull();
  });

  it("reads tool parts and ignores others", () => {
    expect(toolLabel({ type: "tool", tool: "todo_list" })).toBe("todo_list");
    expect(toolLabel({ type: "text", text: "x" })).toBeNull();
  });

  it("never shows a reply twice", () => {
    const messages = [
      { id: "1", role: "user" as const, text: "hi", parts: [] },
      { id: "2", role: "assistant" as const, text: "Hel", parts: [] },
    ];
    const live = { text: "Hello", tools: [], changes: [], pending: true, done: false };
    expect(visibleMessages(messages, live).messages).toHaveLength(1);
    expect(visibleMessages(messages, { ...live, done: true, pending: false }).live).toBeUndefined();
    expect(visibleMessages(messages.slice(0, 1), live).messages).toHaveLength(1);
  });
});

describe("library and accounts", () => {
  const item = (id: string, extra: Partial<LibraryItem>) =>
    ({ id, status: "done", department: "", category: "", topic: "", ...extra }) as LibraryItem;

  it("places every finished item in the tree, even if the tree lacks its path", () => {
    const tree = [{ department: "Health", categories: [{ category: "Habits", topics: ["Sleep"] }] }];
    const branches = browseTree(tree, [
      item("a", { department: "Health", category: "Habits", topic: "Sleep" }),
      item("b", {}),
      item("c", { status: "queued", department: "Health" }),
    ]);
    expect(branches.map((b) => [b.department, b.count])).toEqual([
      ["Health", 1],
      ["Unsorted", 1],
    ]);
  });

  it("builds provider/model ids from connected providers only", () => {
    const groups = modelGroups([
      { id: "openrouter", name: "OpenRouter", connected: true, models: [{ id: "openai/gpt", name: "GPT" }] },
      { id: "google", name: "Google", connected: false, models: [{ id: "g", name: "G" }] },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.models[0]!.value).toBe("openrouter/openai/gpt");
  });

  it("always offers the three main accounts", () => {
    const list = accounts({ providers: [], auth_methods: {} });
    expect(list.map((a) => a.id)).toEqual(["openai", "google", "openrouter"]);
    expect(list[0]!.methods).toEqual([{ type: "api", label: "API key" }]);
  });
});

describe("auth", () => {
  it("signs and verifies a session", async () => {
    vi.stubEnv("SESSION_SECRET", "a".repeat(40));
    const token = await createSessionToken();
    expect(await verifySessionToken(token)).toBe(true);
    expect(await verifySessionToken(`${token}x`)).toBe(false);
    expect(await verifySessionToken(undefined)).toBe(false);
    vi.stubEnv("SESSION_SECRET", "b".repeat(40));
    expect(await verifySessionToken(token)).toBe(false);
  });

  it("fails closed in production without a long secret or a password hash", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SESSION_SECRET", "short");
    vi.stubEnv("APP_PASSWORD_HASH", "");
    await expect(createSessionToken()).rejects.toThrow();
    expect(await checkPassword("dev")).toBe("not-configured");
  });

  it("accepts dev only without a hash, and flags a damaged hash", async () => {
    vi.stubEnv("APP_PASSWORD_HASH", "");
    expect(await checkPassword("dev")).toBe("ok");
    expect(await checkPassword("nope")).toBe("wrong");
    vi.stubEnv("APP_PASSWORD_HASH", "$2b$12");
    expect(await checkPassword("dev")).toBe("not-configured");
  });

  it("only returns to local pages after login", () => {
    expect(safeNextPath("/todos?id=1")).toBe("/todos?id=1");
    for (const bad of ["https://evil.test", "//evil.test", "/\\evil.test", "/login", undefined, "/a\nb"]) {
      expect(safeNextPath(bad)).toBe("/");
    }
  });

  it("opens only the login page, manifest, icons and service worker", () => {
    for (const path of ["/login", "/manifest.webmanifest", "/sw.js", "/icon-192.png", "/wall/ribbon-dark.webp", "/wall/thumb/fold.webp", "/art/bill.webp"]) expect(isPublicPath(path)).toBe(true);
    for (const path of ["/", "/todos", "/api/proxy/todos", "/login/x", "/wall/../api/proxy/todos", "/art/x"]) expect(isPublicPath(path)).toBe(false);
  });
});

describe("proxy", () => {
  let server: Server | undefined;
  afterEach(() => server?.close());

  async function listen(handler: Parameters<typeof createServer>[1]) {
    server = createServer(handler);
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const address = server.address() as { port: number };
    return `http://127.0.0.1:${address.port}`;
  }

  it("joins the target URL", () => {
    expect(targetUrl("http://api:8080/", "todos/1", "?a=b")).toBe("http://api:8080/todos/1?a=b");
  });

  it("forwards method, query and body with the token, and not the cookie", async () => {
    const url = await listen((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        res.writeHead(201, { "content-type": "application/json", "set-cookie": "a=b" });
        res.end(JSON.stringify({ method: req.method, url: req.url, headers: req.headers, body }));
      });
    });
    const request = new Request("http://web/api/proxy/todos?status=all", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: "thirdeye_session=secret", authorization: "Bearer browser" },
      body: '{"a":1}',
    });
    const response = await forward(request, url, "server-token", "todos");
    expect(response.status).toBe(201);
    expect(response.headers.get("set-cookie")).toBeNull();
    const seen = (await response.json()) as { method: string; url: string; body: string; headers: Record<string, string> };
    expect(seen).toMatchObject({ method: "PATCH", url: "/todos?status=all", body: '{"a":1}' });
    expect(seen.headers.authorization).toBe("Bearer server-token");
    expect(seen.headers.cookie).toBeUndefined();
  });

  it("passes events through as they arrive", async () => {
    let finish = () => {};
    const url = await listen((_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("data: first\n\n");
      finish = () => res.end("data: last\n\n");
    });
    const response = await forward(new Request("http://web/api/proxy/chat/events"), url, "t", "chat/events");
    expect(response.headers.get("cache-control")).toBe("no-cache, no-transform");
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    // Arrives while the upstream response is still open.
    expect(decoder.decode((await reader.read()).value)).toBe("data: first\n\n");
    finish();
    expect(decoder.decode((await reader.read()).value)).toContain("last");
  });

  it("does not report a bad API token as a logged-out user", async () => {
    const url = await listen((_req, res) => res.writeHead(401).end());
    const response = await forward(new Request("http://web/api/proxy/todos"), url, "t", "todos");
    expect(response.status).toBe(502);
  });

  it("answers 502 when the API is unreachable", async () => {
    const response = await forward(new Request("http://web/api/proxy/todos"), "http://127.0.0.1:1", "t", "todos");
    expect(response.status).toBe(502);
  });
});
