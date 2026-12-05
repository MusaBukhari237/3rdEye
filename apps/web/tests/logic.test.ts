// To-do, chat and security helpers.
import type { ChatMessage } from "@thirdeye/contract/chat";
import type { Todo } from "@thirdeye/contract";
import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type ChatDetail, composerToken, updateChat, workSummary } from "@/lib/chat";
import { brandOf, logoOf } from "@/lib/logo";
import { recentlyDue } from "@/lib/notifications";
import { checkPassword } from "@/lib/password";
import { forward, targetUrl } from "@/lib/proxy";
import { createSessionToken, isAppOAuthReturn, isPublicPath, safeNextPath, verifySessionToken } from "@/lib/session";
import { applyPatch, filterTodos, groupByProject, patchToday } from "@/lib/todos";

const todo = (id: string, extra: Partial<Todo> = {}): Todo => ({
  id,
  title: id,
  gist: "",
  stage: "todo",
  cover: "",
  thumb: null,
  origin: null,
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

it("only exempts the OAuth callback GET from web session checks", () => {
  expect(isAppOAuthReturn("GET", "/api/proxy/apps/return")).toBe(true);
  expect(isAppOAuthReturn("POST", "/api/proxy/apps/return")).toBe(false);
  expect(isAppOAuthReturn("GET", "/api/proxy/apps")).toBe(false);
  expect(isAppOAuthReturn("GET", "/api/proxy/apps/return/other")).toBe(false);
});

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

describe("chat", () => {
  const message = (id: string, parts: ChatMessage["parts"] = []): ChatMessage => ({ id, role: "assistant", at: "", model: "", parts, error: "" }) as ChatMessage;
  const session = { id: "s", title: "" } as ChatDetail["session"];

  it("adds words to the part they belong to", () => {
    let detail: ChatDetail = { session, messages: [message("m", [{ type: "text", id: "p", text: "Hel" }])] } as ChatDetail;
    detail = updateChat(detail, { type: "delta", session_id: "s", message_id: "m", part_id: "p", text: "lo" });
    expect(detail.messages[0]!.parts).toMatchObject([{ text: "Hello" }]);
  });

  it("knows when a / or @ starts something", () => {
    expect(composerToken("/mo", 3)).toMatchObject({ kind: "command", value: "mo" });
    expect(composerToken("ask @Sa", 7)).toMatchObject({ kind: "mention", value: "Sa" });
    expect(composerToken("either/or", 9)).toBeNull();
  });

  it("sums up the steps in words", () => {
    const tool = (kind: string) => ({ type: "tool", id: kind, title: "", kind, status: "done", input: "", output: "", diffs: [] }) as unknown as Parameters<typeof workSummary>[0][number];
    expect(workSummary([tool("read"), tool("search"), tool("run")])).toBe("Read 2 sources, 1 more");
  });
});

describe("brands", () => {
  it("finds the name in an address", () => {
    expect(["billing@mail.netflix.com", "https://www.shop.example.co.uk/x", "Netflix", "notion.so"].map(brandOf)).toEqual(["netflix", "example", "Netflix", "notion"]);
  });

  it("has a logo, or a letter on a colour that stays the same", () => {
    expect(logoOf("netflix")).toMatchObject({ name: "Netflix", src: "/logos/netflix.svg" });
    expect(logoOf("My Plumber").src).toBeNull();
    expect(logoOf("My Plumber")).toEqual(logoOf("My Plumber"));
    expect(logoOf("constructor").src).toBeNull();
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
    for (const path of ["/login", "/manifest.webmanifest", "/sw.js", "/icon-192.png", "/wall/ribbon-dark.webp", "/wall/thumb/fold.webp", "/art/bill.webp", "/logos/github.svg", "/icon-light.svg"]) expect(isPublicPath(path)).toBe(true);
    for (const path of ["/", "/todos", "/api/proxy/todos", "/login/x", "/wall/../api/proxy/todos", "/art/x", "/logos/../api/proxy/todos"]) expect(isPublicPath(path)).toBe(false);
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
