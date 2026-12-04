import type { Capture, ChatEvent, ChatMessage, LibraryItem, ProvidersResponse, Settings, Today, Todo } from "@thirdeye/contract";
import { beforeEach, describe, expect, it } from "vitest";
import { parseChatEvent } from "@/lib/chat";
import { handleMock, mockTiming, resetMock } from "@/lib/mock";

async function call<T = unknown>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
  const url = new URL(path, "http://localhost/api/proxy/");
  const request = new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  const response = await handleMock(request, url.pathname.replace("/api/proxy/", ""));
  return { status: response.status, data: (await response.json()) as T };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(() => {
  Object.assign(mockTiming, { libraryStep: 20, chatChunk: 1, oauth: 5 });
  resetMock();
});

describe("todos", () => {
  it("creates, searches, completes, reopens and deletes", async () => {
    const created = await call<Todo>("POST", "todos", { title: "  Buy milk ", description: "oat", project: "Home" });
    expect(created.status).toBe(201);
    expect(created.data).toMatchObject({ title: "Buy milk", status: "open", source: "me", priority: 0 });

    const search = await call<Todo[]>("GET", "todos?status=all&q=OAT");
    expect(search.data.map((t) => t.id)).toContain(created.data.id);
    const other = await call<Todo[]>("GET", "todos?status=all&project=Work");
    expect(other.data.every((t) => t.project === "Work")).toBe(true);

    const done = await call<Todo>("PATCH", `todos/${created.data.id}`, { status: "done" });
    expect(done.data.done_at).not.toBeNull();
    const openList = await call<Todo[]>("GET", "todos");
    expect(openList.data.some((t) => t.id === created.data.id)).toBe(false);

    const reopened = await call<Todo>("PATCH", `todos/${created.data.id}`, { status: "open" });
    expect(reopened.data.done_at).toBeNull();

    expect((await call("DELETE", `todos/${created.data.id}`)).data).toEqual({ ok: true });
    expect((await call("PATCH", `todos/${created.data.id}`, { title: "x" })).status).toBe(404);
  });

  it("rejects an empty title", async () => {
    expect((await call("POST", "todos", { title: "  " })).status).toBe(400);
  });

  it("lists due reminders and re-arms them when the time changes", async () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    const { data } = await call<Todo>("POST", "todos", { title: "Ping", remind_at: past });
    expect((await call<Todo[]>("GET", "reminders/due")).data.map((t) => t.id)).toContain(data.id);

    await call("PATCH", `todos/${data.id}`, { reminded_at: past });
    expect((await call<Todo[]>("GET", "reminders/due")).data.map((t) => t.id)).not.toContain(data.id);

    const later = new Date(Date.now() + 3_600_000).toISOString();
    const moved = await call<Todo>("PATCH", `todos/${data.id}`, { remind_at: later });
    expect(moved.data.reminded_at).toBeNull();
  });

  it("builds the Today view", async () => {
    const { data } = await call<Today>("GET", "today");
    expect(data.overdue.length).toBeGreaterThan(0);
    expect(data.upcoming_reminders.length).toBeGreaterThan(0);
    expect(data.new_captures).toBe(2);
  });
});

describe("captures, settings and push", () => {
  it("adds and updates a capture", async () => {
    const { data } = await call<Capture>("POST", "captures", { kind: "link", content: "https://example.com" });
    expect(data).toMatchObject({ kind: "link", status: "new" });
    const updated = await call<Capture>("PATCH", `captures/${data.id}`, { status: "processed", note: "Filed" });
    expect(updated.data.processed_at).not.toBeNull();
    const fresh = await call<Capture[]>("GET", "captures?status=new");
    expect(fresh.data.some((c) => c.id === data.id)).toBe(false);
  });

  it("merges partial settings", async () => {
    await call("PUT", "settings", { "media.route": "gemini_api" });
    const { data } = await call<Settings>("GET", "settings");
    expect(data["media.route"]).toBe("gemini_api");
    expect(data.timezone).toBe("Asia/Karachi");
  });

  it("answers the push and health endpoints", async () => {
    expect((await call("GET", "health")).data).toMatchObject({ ok: true });
    expect((await call("GET", "push/vapid-public-key")).data).toEqual({ key: "" });
    expect((await call("POST", "push/subscribe", { endpoint: "x" })).data).toEqual({ ok: true });
    expect((await call("GET", "nothing")).status).toBe(404);
  });
});

describe("library", () => {
  it("moves links through the pipeline, fails some, and retries", async () => {
    const added = await call<LibraryItem[]>("POST", "library", {
      urls: ["https://youtu.be/abc", "https://example.com/will-fail"],
    });
    expect(added.data.map((i) => [i.status, i.platform])).toEqual([
      ["queued", "youtube"],
      ["queued", "web"],
    ]);
    await sleep(120);
    const list = (await call<LibraryItem[]>("GET", "library")).data;
    const [good, bad] = added.data.map((a) => list.find((i) => i.id === a.id)!);
    expect(good!.status).toBe("done");
    expect(bad!.status).toBe("failed");
    expect(bad!.error).not.toBe("");
    expect(good).not.toHaveProperty("startedAt");

    const tree = (await call<{ department: string }[]>("GET", "library/tree")).data;
    expect(tree.map((n) => n.department)).toContain(good!.department);

    expect((await call<LibraryItem>("POST", `library/${bad!.id}/retry`)).data.status).toBe("queued");
    await sleep(120);
    const after = (await call<LibraryItem[]>("GET", "library?status=done")).data;
    expect(after.map((i) => i.id)).toContain(bad!.id);
  });

  it("rejects anything that is not a list of links", async () => {
    expect((await call("POST", "library", { urls: ["nope"] })).status).toBe(400);
    expect((await call("POST", "library", {})).status).toBe(400);
  });
});

describe("providers", () => {
  const connected = async (id: string) =>
    (await call<ProvidersResponse>("GET", "providers")).data.providers.find((p) => p.id === id)!.connected;

  it("connects with a code, a key, and disconnects", async () => {
    const start = await call<{ method: string }>("POST", "providers/google/oauth/start", { method: 0 });
    expect(start.data.method).toBe("code");
    expect((await call("POST", "providers/google/oauth/finish", { method: 0 })).status).toBe(400);
    await call("POST", "providers/google/oauth/finish", { method: 0, code: "abc" });
    expect(await connected("google")).toBe(true);

    await call("DELETE", "providers/google/auth");
    expect(await connected("google")).toBe(false);

    expect((await call("PUT", "providers/openrouter/key", { key: " " })).status).toBe(400);
    await call("PUT", "providers/openrouter/key", { key: "test" });
    expect(await connected("openrouter")).toBe(true);
  });

  it("finishes an automatic sign-in", async () => {
    await call("DELETE", "providers/openai/auth");
    expect((await call<{ method: string }>("POST", "providers/openai/oauth/start", { method: 0 })).data.method).toBe("auto");
    await call("POST", "providers/openai/oauth/finish", { method: 0 });
    expect(await connected("openai")).toBe(true);
  });
});

describe("chat", () => {
  it("streams a reply", async () => {
    const abort = new AbortController();
    const stream = await handleMock(
      new Request("http://localhost/api/proxy/chat/events", { signal: abort.signal }),
      "chat/events",
    );
    expect(stream.headers.get("content-type")).toContain("text/event-stream");

    const { data: session } = await call<{ id: string }>("POST", "chat/sessions", { agent: "hq" });
    const sent = await call("POST", `chat/sessions/${session.id}/messages`, { text: "hello there" });
    expect(sent.status).toBe(202);

    const reader = stream.body!.getReader();
    const decoder = new TextDecoder();
    const events: ChatEvent[] = [];
    let buffer = "";
    while (events.at(-1)?.type !== "done") {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split("\n\n");
      buffer = blocks.pop()!;
      for (const block of blocks) {
        const event = block.startsWith("data: ") ? parseChatEvent(block.slice(6)) : null;
        if (event) events.push(event);
      }
    }
    abort.abort();

    expect(events[0]).toMatchObject({ type: "tool", session_id: session.id });
    const text = events.filter((e) => e.type === "delta").map((e) => e.text).join("");
    const messages = (await call<ChatMessage[]>("GET", `chat/sessions/${session.id}/messages`)).data;
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(messages[1]!.text).toBe(text);
    expect(text.length).toBeGreaterThan(0);

    const sessions = (await call<{ id: string; title: string }[]>("GET", "chat/sessions")).data;
    expect(sessions.find((s) => s.id === session.id)?.title).toBe("hello there");
    await call("DELETE", `chat/sessions/${session.id}`);
    expect((await call("GET", `chat/sessions/${session.id}/messages`)).status).toBe(404);
  });

  it("needs a known agent and some text", async () => {
    expect((await call("POST", "chat/sessions", { agent: "x" })).status).toBe(400);
    const { data } = await call<{ id: string }>("POST", "chat/sessions", { agent: "brain" });
    expect((await call("POST", `chat/sessions/${data.id}/messages`, { text: "" })).status).toBe(400);
  });
});
