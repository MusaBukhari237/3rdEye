// Run after the build: pnpm --filter @thirdeye/api exec node test/http-smoke.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const dir = mkdtempSync(path.join(tmpdir(), "thirdeye-http-smoke-"));
const vault = path.join(dir, "vault");
const data = path.join(dir, "data");
mkdirSync(vault);
const apiToken = randomUUID();
const mcpToken = randomUUID();
const messages = new Map();
const streams = new Set();
let base;
let seenPrompt;
let counter = 0;
let requests = 0;

function emit(type, properties) {
  for (const stream of streams) stream.write(`data: ${JSON.stringify({ type, properties })}\n\n`);
}

async function request(method, url, body, expected = 200) {
  const response = await fetch(base + url, {
    method, headers: { authorization: `Bearer ${apiToken}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(5000),
  });
  requests++;
  if (response.status !== expected) throw new Error(`${method} ${url}: expected ${expected}, got ${response.status}: ${await response.text()}`);
  return response;
}

const json = async (...args) => (await request(...args)).json();
const query = (note) => "?path=" + encodeURIComponent(note);

async function mcp(name, args) {
  const response = await fetch(base + "/mcp", {
    method: "POST",
    headers: { authorization: `Bearer ${mcpToken}`, "content-type": "application/json", accept: "application/json,text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++counter, method: "tools/call", params: { name, arguments: args } }),
    signal: AbortSignal.timeout(5000),
  });
  requests++;
  assert.equal(response.status, 200);
  const { result, error } = await response.json();
  assert.equal(error, undefined);
  assert.ok(!result.isError, result.content[0].text);
  return JSON.parse(result.content[0].text);
}

const opencode = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const [root, session, sub] = url.pathname.slice(1).split("/");
  const send = (value, status = 200) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(value));
  };
  const body = async () => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    return JSON.parse(Buffer.concat(chunks).toString() || "{}");
  };
  try {
    if (url.pathname === "/global/health") return send({ healthy: true, version: "mock" });
    if (url.pathname === "/mcp") return send({ home: { status: "connected" } });
    if (root === "event") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      streams.add(res);
      emit("server.connected", {});
      res.on("close", () => streams.delete(res));
      return;
    }
    if (root !== "session") return send({ error: "Unexpected mock endpoint" }, 404);
    if (req.method === "POST" && !session) {
      const input = await body();
      const id = "ses_" + ++counter;
      messages.set(id, []);
      return send({ id, title: input.title ?? "Test", time: { updated: Date.now() } });
    }
    if (req.method === "DELETE" && session) {
      messages.delete(session);
      return send(true);
    }
    if (sub === "abort") return send(true);
    if (sub !== "message") return send({ error: "Unexpected mock endpoint" }, 404);
    if (req.method === "GET") return send(messages.get(session));
    const input = await body();
    const userID = "user_" + ++counter;
    const replyID = "reply_" + ++counter;
    const textPart = (id, text) => ({ type: "text", text, id: "part_" + ++counter, sessionID: session, messageID: id });
    messages.get(session).push({
      info: { role: "user", id: userID, sessionID: session },
      parts: input.parts.map((part) => ({ ...textPart(userID, part.text), ...part })),
    });
    emit("session.status", { sessionID: session, status: { type: "busy" } });
    const reply = { info: { id: replyID, role: "assistant", sessionID: session }, parts: [] };
    if (input.tools?.["*"] === false) {
      await delay(200);
      reply.parts.push(textPart(replyID, JSON.stringify({ summary: "Local check", actions: [{
        type: "heartbeat_finding", source: "chats", title: "Read the channel", detail: "One message was updated",
      }] })));
    } else {
      seenPrompt = input;
      const result = await mcp("todo_add", { title: "Created in chat" });
      const part = {
        type: "tool", tool: "home_todo_add", id: "part_" + ++counter, sessionID: session, messageID: replyID,
        callID: "call_" + ++counter, state: { status: "completed", output: JSON.stringify(result) },
      };
      reply.parts.push(part, textPart(replyID, "Done"));
      emit("message.part.updated", { sessionID: session, part });
      emit("message.part.updated", { sessionID: session, part }); // repeat delivery must not emit two changes
    }
    messages.get(session).push(reply);
    emit("session.idle", { sessionID: session });
    return send(reply);
  } catch (err) {
    return send({ error: String(err) }, 500);
  }
});

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jk90AAAAASUVORK5CYII=";
let child;
let reader;
try {
  await new Promise((resolve) => opencode.listen(0, "127.0.0.1", resolve));
  const upstream = "http://127.0.0.1:" + opencode.address().port;
  child = spawn(process.execPath, [fileURLToPath(new URL("../dist/index.js", import.meta.url))], {
    env: { ...process.env, DATA_DIR: data, VAULT_DIR: vault, PORT: "0", OPENCODE_URL: upstream,
      API_TOKEN: apiToken, MCP_TOKEN: mcpToken, OPENCODE_SERVER_PASSWORD: randomUUID(),
      VAPID_PUBLIC_KEY: "", VAPID_PRIVATE_KEY: "", VAPID_SUBJECT: "", GEMINI_API_KEY: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stderr.on("data", (chunk) => { logs += chunk.toString(); });
  const output = createInterface({ input: child.stdout });
  base = await Promise.race([
    new Promise((resolve, reject) => {
      child.once("exit", (code) => reject(new Error(`API exited ${code}: ${logs}`)));
      output.on("line", (line) => {
        const port = /listening on port (\d+)/.exec(line)?.[1];
        if (port) resolve(`http://127.0.0.1:${port}`);
      });
    }),
    delay(5000, null, { ref: false }).then(() => { throw new Error("API startup timed out: " + logs); }),
  ]);

  assert.deepEqual(await json("GET", "/health"), { ok: true, opencode: true });
  await json("PUT", "/settings", { "heartbeat.enabled": false, "heartbeat.sources": ["chats"] });
  const initialTreeSize = (await json("GET", "/memory/tree")).length;

  const { url: image } = await json("POST", "/files", { mime: "image/png", data: png }, 201);
  const file = await request("GET", image);
  assert.equal(file.headers.get("x-content-type-options"), "nosniff");
  assert.equal(Buffer.from(await file.arrayBuffer()).toString("base64"), png);
  await json("POST", "/files", { mime: "image/png", data: Buffer.from("<svg/>").toString("base64") }, 400);
  const todo = await json("POST", "/todos", {
    title: "Smoke repeat", gist: "Keep it fresh", stage: "doing", cover: image, repeat: "daily",
    steps: [{ text: "One step", done: true }], due_at: "2026-12-04",
  });
  assert.equal(todo.cover, image);
  await json("PATCH", "/todos/" + todo.id, { status: "done" });
  const series = (await json("GET", "/todos?status=open")).find((row) => row.series_id === todo.series_id);
  assert.deepEqual(series.steps, [{ text: "One step", done: false }]);
  await json("PATCH", "/todos/" + todo.id, { status: "open" });
  await json("DELETE", "/todos/" + todo.id);

  const page = await json("PUT", "/memory/note", { path: "Source.md", content: "# Source\nFirst" });
  await json("PUT", "/memory/note", { path: "Link.md", content: "[[Source]]" });
  assert.equal((await json("GET", "/memory/note" + query(page.path))).backlinks[0].path, "Link.md");
  assert.equal((await json("GET", "/memory/tree")).length, initialTreeSize + 2);
  assert.ok((await json("GET", "/memory/search?q=first")).some(({ path: found }) => found === page.path));
  const testEdges = async () => (await json("GET", "/memory/graph")).edges.filter(([from]) => from === "Link.md");
  assert.deepEqual(await testEdges(), [["Link.md", page.path]]);
  const [initial] = await json("GET", "/memory/history" + query(page.path));
  const direct = "# External edit";
  writeFileSync(path.join(vault, page.path), direct);
  const conflict = await json("PUT", "/memory/note", { path: page.path, content: "stale", base_hash: page.hash }, 409);
  assert.equal(conflict.current.content, direct);
  assert.equal((await json("GET", "/memory/history" + query(page.path)))[0].author, "external");
  await json("POST", "/memory/restore", { path: page.path, id: initial.id });
  assert.equal((await json("POST", "/memory/move", { from: page.path, to: "Moved.md" })).path, "Moved.md");
  assert.deepEqual(await testEdges(), [["Link.md", "Moved.md"]]);
  await json("DELETE", "/memory/note" + query("Moved.md"));
  await json("GET", "/memory/note" + query("Moved.md"), undefined, 404);

  const note = await mcp("memory_write", { path: "Agent.md", content: "MCP note", actor: "hq" });
  const appended = await mcp("memory_append", { path: "Agent.md", text: "More", actor: "hq" });
  assert.equal((await mcp("memory_read", { path: "Agent.md" })).content, "MCP note\nMore");
  assert.ok((await mcp("memory_list", {})).count > 0);
  assert.equal((await mcp("memory_search", { q: "MCP note" })).count, 1);
  await json("POST", "/activity/" + note.activity_id + "/undo", undefined, 409);
  await json("POST", "/activity/" + appended.activity_id + "/undo");
  await json("POST", "/activity/" + note.activity_id + "/undo");
  const made = await mcp("todo_add", { title: "Remove me" });
  const deleted = await mcp("todo_delete", { id: made.id });
  await json("POST", "/activity/" + deleted.activity_id + "/undo");

  const signal = { source: "chats", items: [{ key: "thread", title: "A chat", detail: "Something changed", at: new Date().toISOString() }] };
  assert.equal((await json("POST", "/signals", signal)).stored, 1);
  assert.equal((await json("POST", "/signals", { ...signal, items: [{ ...signal.items[0], title: "Updated" }] })).stored, 1);
  const run = await json("POST", "/heartbeat/run", undefined, 202);
  await json("POST", "/heartbeat/run", undefined, 409);
  let done;
  for (let i = 0; i < 50 && !done; i++) {
    const latest = (await json("GET", "/heartbeat")).runs.find((item) => item.id === run.id);
    if (latest.status !== "running") done = latest;
    else await delay(50);
  }
  assert.equal(done?.status, "done", done?.error);
  assert.equal((await json("PATCH", "/heartbeat/findings/" + done.findings[0].id, { state: "kept" })).state, "kept");
  const finding = await mcp("heartbeat_finding", { source: "chats", title: "Another finding", detail: "One more" });
  await json("POST", "/activity/" + finding.activity_id + "/undo");

  const { id } = await json("POST", "/chat/sessions", { agent: "hq" });
  const sse = await request("GET", "/chat/events");
  reader = sse.body.pipeThrough(new TextDecoderStream()).getReader();
  await json("POST", `/chat/sessions/${id}/messages`, {
    text: "Make a to-do", model: "custom/test/model", effort: "high", context: { page: "memory", note_path: "Link.md" },
  }, 202);
  let stream = "";
  while (!stream.includes('"type":"done"')) {
    const next = await reader.read();
    if (next.done) break;
    stream += next.value;
  }
  const events = stream.split("\n").filter((line) => line.startsWith("data: ")).map((line) => JSON.parse(line.slice(6)));
  const changes = events.filter((event) => event.type === "change");
  assert.equal(changes.length, 1);
  assert.equal(changes[0].session_id, id);
  assert.equal(changes[0].activity.actor, "hq");
  assert.deepEqual(seenPrompt.model, { providerID: "custom", modelID: "test/model" });
  assert.equal(seenPrompt.variant, "high");
  assert.equal(seenPrompt.parts[0].synthetic, true);
  assert.match(seenPrompt.parts[0].text, /Link\.md/);
  const history = await json("GET", `/chat/sessions/${id}/messages`);
  assert.equal(history[0].text, "Make a to-do");
  assert.ok((await json("GET", "/activity?limit=10")).some((entry) => entry.id === changes[0].activity.id));
  await json("POST", "/activity/" + changes[0].activity.id + "/undo");
  console.log(`Built-server HTTP smoke passed (${requests} requests) against a temporary database and vault.`);
} finally {
  await reader?.cancel().catch(() => {});
  if (child?.exitCode === null) {
    const closed = new Promise((resolve) => child.once("exit", resolve));
    child.kill();
    await closed;
  }
  opencode.closeAllConnections();
  await new Promise((resolve) => opencode.close(resolve));
  rmSync(dir, { recursive: true, force: true });
}
