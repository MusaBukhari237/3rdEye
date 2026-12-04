import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";
import { BuiltinRuntime } from "../src/builtin/runtime.js";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/index.js";
import { MemoryVault } from "../src/memory/vault.js";
import { replyText } from "../src/opencode/prompt.js";
import { saveSettings } from "../src/repo/settings.js";
import { listTodos } from "../src/repo/todos.js";
import { SecretStore } from "../src/secrets.js";

const CONFIG_KEY = "42".repeat(32);
const PROVIDER_KEY = "mock-provider-key";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jk90AAAAASUVORK5CYII=";
const seedDir = fileURLToPath(new URL("../../../vault/", import.meta.url));
const choice = (delta: unknown, finish_reason: string | null = null) => ({ choices: [{ delta, finish_reason }] });
const answer = (content: string) => sse(choice({ content }, "stop"));
const call = (name: string, args: string) => ({ tool_calls: [{ index: 0, id: "call_example", function: { name, arguments: args } }] });

function sse(...frames: unknown[]): Response {
  const encoder = new TextEncoder();
  const body = frames.map((frame) => `data: ${JSON.stringify(frame)}\r\n\r\n`).join("") + "data: [DONE]\r\n\r\n";
  return new Response(new ReadableStream({
    start(controller) {
      for (let offset = 0; offset < body.length; offset += 9) controller.enqueue(encoder.encode(body.slice(offset, offset + 9)));
      controller.close();
    },
  }), { headers: { "content-type": "text/event-stream" } });
}

let dir: string;
let vaultDir: string;
let db: ReturnType<typeof openDatabase>;
let vault: MemoryVault;
const dbPath = () => path.join(dir, "test.db");

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "thirdeye-runtime-"));
  vaultDir = path.join(dir, "vault");
  db = openDatabase(dbPath());
  vault = new MemoryVault(vaultDir, dir);
  vault.seed(seedDir);
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const runtime = (fetcher: typeof fetch, options: { key?: string; timeoutMs?: number; maxSteps?: number } = {}) => new BuiltinRuntime({
  db, vaultDir, seedDir, secrets: new SecretStore(dir, options.key ?? CONFIG_KEY), tools: { vault },
  fetcher, timeoutMs: options.timeoutMs, maxSteps: options.maxSteps,
});

const prompt = (model = "fixture", providerID = "custom") => ({
  agent: "brain", model: { providerID, modelID: model }, parts: [{ type: "text" as const, text: "Add the test to-do" }],
});

it("defaults to OpenCode, allows builtin without an OpenCode password and validates the runtime", () => {
  const env = { API_TOKEN: "test-api-authentication", MCP_TOKEN: "test-mcp-authentication" };
  expect(loadConfig({ ...env, OPENCODE_SERVER_PASSWORD: "fixture" }).agentRuntime).toBe("opencode");
  expect(loadConfig({ ...env, AGENT_RUNTIME: "builtin", API_HOST: "127.0.0.1", PORT: "0" })).toMatchObject({
    agentRuntime: "builtin", opencodePassword: "", host: "127.0.0.1", port: 0,
  });
  expect(() => loadConfig({ ...env, AGENT_RUNTIME: "other" })).toThrow("AGENT_RUNTIME");
  expect(() => loadConfig({ ...env, AGENT_RUNTIME: "builtin", SECRETS_KEY: "short" })).toThrow("32 bytes");
});

it("uses the configured provider endpoints and credentials and never follows provider redirects", async () => {
  const seen = new Map<string, string | null>();
  const api = runtime(async (url, init) => {
    expect(init?.redirect).toBe("error");
    seen.set(String(url), new Headers(init?.headers).get("authorization"));
    return Response.json({ data: [{ id: "fixture", name: "Fixture model" }] });
  });
  for (const id of ["openai", "openrouter", "google"]) await api.setApiKey(id, PROVIDER_KEY);
  await expect(api.configureProvider("openai", { base_url: "http://127.0.0.1:1/v1" })).rejects.toThrow("Only Ollama");
  for (const base_url of ["file:///test", "http://user:pass@localhost", "http://localhost/v1?token=a", "https://local\test/v1"]) {
    await expect(api.configureProvider("custom", { base_url })).rejects.toThrow("base URL");
  }
  await api.configureProvider("custom", { base_url: "http://127.0.0.1:30123/v1/", key: PROVIDER_KEY });
  const providers = await api.listProviders();
  expect(providers.connected).toEqual(["openai", "openrouter", "google", "ollama", "custom"]);
  expect(providers.all.at(-1)).toMatchObject({ base_url: "http://127.0.0.1:30123/v1", models: { fixture: { name: "Fixture model" } } });
  expect(Object.fromEntries(seen)).toEqual({
    "https://api.openai.com/v1/models": `Bearer ${PROVIDER_KEY}`,
    "https://openrouter.ai/api/v1/models": `Bearer ${PROVIDER_KEY}`,
    "https://generativelanguage.googleapis.com/v1beta/openai/models": `Bearer ${PROVIDER_KEY}`,
    "http://127.0.0.1:11434/v1/models": null,
    "http://127.0.0.1:30123/v1/models": `Bearer ${PROVIDER_KEY}`,
  });
  expect(JSON.stringify(db.prepare("SELECT * FROM builtin_providers").all())).not.toContain(PROVIDER_KEY);
  const wrongKey = runtime(async () => { throw new Error("This provider must not be called"); }, { key: "00".repeat(32) });
  expect((await wrongKey.prompt((await wrongKey.createSession()).id, prompt())).info).toMatchObject({
    error: { data: { message: expect.stringContaining("Restore the original secrets key") } },
  });
  await api.configureProvider("custom", { base_url: "http://localhost:30234/v1" });
  await api.listProviders();
  expect(seen.get("http://localhost:30234/v1/models")).toBeNull();
});

it("runs the same MCP tools, uses vault identity instructions, streams deltas and persists a coherent history", async () => {
  saveSettings(db, { "owner.name": "Example Owner" });
  const bodies: any[] = [];
  const api = runtime(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    bodies.push(body);
    if (bodies.length === 1) return sse(
      choice(call("home_todo_add", '{"title":"Test ')),
      choice({ tool_calls: [{ index: 0, function: { arguments: 'to-do"}' } }] }, "tool_calls"),
    );
    return sse(choice({ content: "Added " }), choice({ content: "the to-do." }, "stop"));
  });
  await api.configureProvider("custom", { base_url: "http://127.0.0.1:30123/v1" });
  const session = await api.createSession();
  const stream = new AbortController();
  const iterator = (await api.subscribe(stream.signal))[Symbol.asyncIterator]();
  const observed: string[] = [];
  const drain = (async () => {
    for (;;) {
      const next = await iterator.next();
      if (next.done) break;
      observed.push(next.value.type);
    }
  })();
  const reply = await api.prompt(session.id, { ...prompt(), variant: "high", parts: [
    { type: "text", text: "Make a to-do" }, { type: "file", mime: "image/png", url: `data:image/png;base64,${PNG}` },
  ] });
  stream.abort();
  await drain;
  expect(reply.info).not.toHaveProperty("error");
  expect(replyText(reply)).toBe("Added the to-do.");
  expect(observed.filter((name) => name === "message.part.delta")).toHaveLength(2);
  expect(observed).toContain("session.idle");
  expect(bodies[0].reasoning_effort).toBe("high");
  expect(bodies[0].messages[0].content).toMatch(/Example Owner/);
  expect(bodies[0].messages[0].content).toContain("You are **Brain**");
  expect(bodies[0].messages[1].content[1]).toMatchObject({ type: "image_url" });
  expect(bodies[0].tools).toEqual(expect.arrayContaining([expect.objectContaining({ function: expect.objectContaining({ name: "home_todo_add" }) })]));
  expect(bodies[1].messages.at(-1)).toMatchObject({ role: "tool", tool_call_id: "call_example", content: expect.stringContaining("activity_id") });
  expect(listTodos(db)).toMatchObject([{ title: "Test to-do" }]);
  db.close();
  db = openDatabase(dbPath());
  const reopened = runtime(async () => answer("Still here"));
  expect(await reopened.listSessions()).toMatchObject([{ id: session.id, title: "Make a to-do" }]);
  expect((await reopened.messages(session.id)).map(({ info }) => info.role)).toEqual(["user", "assistant"]);
  expect(replyText(await reopened.prompt(session.id, prompt()))).toBe("Still here");
});

it("blocks tools on a restricted turn even if the provider tries to add a task", async () => {
  const api = runtime(async (_url, init) => {
    expect(JSON.parse(String(init?.body))).not.toHaveProperty("tools");
    return sse(choice(call("home_todo_add", '{"title":"Unauthorized"}'), "tool_calls"));
  });
  const session = await api.createSession("Heartbeat", [{ permission: "*", pattern: "*", action: "deny" }]);
  const reply = await api.prompt(session.id, { ...prompt("fixture", "ollama"), tools: { "*": false } });
  expect(reply.info).toMatchObject({ error: { data: { message: expect.stringContaining("tools were disabled") } } });
  expect(listTodos(db)).toEqual([]);
});

it("refuses private page URLs and traversal in tools while allowing an explicitly local provider", async () => {
  const visited: string[] = [];
  let steps = 0;
  const api = runtime(async (url, init) => {
    visited.push(String(url));
    const messages = JSON.parse(String(init?.body)).messages;
    if (++steps === 1) return sse(choice({ tool_calls: [
      { index: 0, id: "page", function: { name: "page_read", arguments: '{"url":"http://169.254.169.254/"}' } },
      { index: 1, id: "note", function: { name: "home_memory_write", arguments: '{"path":"../escaped.md","content":"Attempt"}' } },
    ] }, "tool_calls"));
    expect(messages.at(-2).content).toContain("private network");
    expect(messages.at(-1).content).toContain("vault-relative");
    return answer("Both blocked.");
  });
  await api.configureProvider("custom", { base_url: "http://127.0.0.1:30123/v1" });
  const session = await api.createSession();
  expect(replyText(await api.prompt(session.id, prompt()))).toBe("Both blocked.");
  expect(visited).toEqual(Array(2).fill("http://127.0.0.1:30123/v1/chat/completions"));
  expect(vault.tree().find(({ path: name }) => name.includes("escaped.md"))).toBeUndefined();
});

it("stops at the step limit and aborts a running provider request", async () => {
  const looping = runtime(async () => sse(choice(call("home_now", "{}"), "tool_calls")), { maxSteps: 2 });
  const loop = await looping.createSession();
  const exhausted = await looping.prompt(loop.id, prompt("fixture", "ollama"));
  expect(exhausted.info).toMatchObject({ error: { data: { message: expect.stringContaining("tool-step limit") } } });
  expect(exhausted.parts.filter((part) => part.type === "tool")).toHaveLength(2);
  let requested!: () => void;
  const start = new Promise<void>((resolve) => { requested = resolve; });
  const aborting = runtime(async (_url, init) => {
    requested();
    return new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true }));
  });
  const session = await aborting.createSession();
  const pending = aborting.prompt(session.id, prompt("fixture", "ollama"));
  await start;
  expect(await aborting.sessionStatus()).toEqual({ [session.id]: { type: "busy" } });
  await aborting.abort(session.id);
  expect((await pending).info).toMatchObject({ error: { name: "MessageAbortedError" } });
  expect(await aborting.sessionStatus()).toEqual({});
});

it("does not reveal provider response text on wrong API keys", async () => {
  const api = runtime(async () => new Response(`Rejected ${PROVIDER_KEY}`, { status: 401 }));
  await api.setApiKey("openai", PROVIDER_KEY);
  const session = await api.createSession();
  const reply = await api.prompt(session.id, prompt("fixture", "openai"));
  expect(reply.info).toMatchObject({ error: { data: { message: expect.stringContaining("rejected the API key") } } });
  expect(JSON.stringify(reply)).not.toContain(PROVIDER_KEY);
});
