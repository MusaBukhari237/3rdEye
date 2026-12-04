// Run after the API build: node apps/api/test/builtin-http-smoke.mjs
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadConfig, startServer } from "../dist/index.js";

const root = mkdtempSync(path.join(tmpdir(), "thirdeye-builtin-http-"));
const apiToken = randomUUID();
const providerKey = randomUUID();
const requests = [];
const failure = [];
let api;
let reader;
let count = 0;
const model = createServer(async (req, res) => {
  try {
    if (req.url === "/v1/models") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "fixture/model" }] }));
      return;
    }
    assert.equal(req.url, "/v1/chat/completions");
    assert.equal(req.headers.authorization, "Bearer " + providerKey);
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const request = JSON.parse(Buffer.concat(chunks).toString());
    requests.push(request);
    if (request.model === "unavailable") {
      res.writeHead(429, { "content-type": "text/plain" }).end("synthetic exhausted quota");
      return;
    }
    assert.equal(request.model, "fixture/model");
    const previous = request.messages.at(-1);
    res.writeHead(200, { "content-type": "text/event-stream" });
    function emit(delta, finish_reason) {
      res.write(`data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\n`);
    }
    if (previous.role === "user") {
      assert.equal(request.reasoning_effort, "high");
      assert.ok(request.tools.some((tool) => tool.function.name === "home_todo_add"));
      assert.match(request.messages[0].content, /Test Owner/);
      assert.match(previous.content, /"page":"today"/);
      emit({ tool_calls: [{ index: 0, id: "call_add", type: "function", function: {
        name: "home_todo_add", arguments: '{"title":"Built-in smoke',
      } }] }, null);
      emit({ tool_calls: [{ index: 0, function: { arguments: ' to-do"}' } }] }, "tool_calls");
    } else {
      assert.equal(previous.role, "tool");
      assert.equal(previous.tool_call_id, "call_add");
      assert.ok(JSON.parse(previous.content).activity_id);
      emit({ content: "Created " }, null);
      emit({ content: "the to-do." }, "stop");
    }
    res.end("data: [DONE]\n\n");
  } catch (error) {
    failure.push(error);
    res.destroy();
  }
});

try {
  await new Promise((resolve) => model.listen(0, "127.0.0.1", resolve));
  const upstream = `http://127.0.0.1:${model.address().port}/v1`;
  const config = loadConfig({
    API_HOST: "127.0.0.1", PORT: "0", AGENT_RUNTIME: "builtin",
    API_TOKEN: apiToken, MCP_TOKEN: randomUUID(),
    DATA_DIR: path.join(root, "data"), VAULT_DIR: path.join(root, "vault"),
  });
  const logger = { info() {}, warn() {}, error(_message, error) { failure.push(error); } };
  api = await startServer(config, logger);
  async function request(method, url, body, status = 200) {
    count++;
    const res = await fetch(`http://127.0.0.1:${api.port}${url}`, {
      method, signal: AbortSignal.timeout(12_000),
      headers: { authorization: "Bearer " + apiToken, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (res.status !== status) throw new Error(`${method} ${url} returned ${res.status}: ${await res.text()}`);
    return url === "/chat/events" ? res : res.json();
  }
  assert.deepEqual(await request("GET", "/health"), { ok: true, opencode: true });
  assert.equal((await request("GET", "/memory/note?path=10-me%2Fprofile.md")).title, "Profile");
  await request("PUT", "/settings", { "owner.name": "Test Owner", "heartbeat.enabled": false, "models.fallback": "custom/fixture/model" });
  await request("PUT", "/providers/custom/key", { base_url: upstream, key: providerKey });
  await request("PUT", "/providers/ollama/key", { base_url: upstream });
  const providers = await request("GET", "/providers");
  assert.equal(providers.runtime, "builtin");
  assert.ok(providers.providers.find(({ id }) => id === "custom").models.some(({ id }) => id === "fixture/model"));
  const { id } = await request("POST", "/chat/sessions", { agent: "brain" });
  const events = await request("GET", "/chat/events");
  reader = events.body.pipeThrough(new TextDecoderStream()).getReader();
  await request("POST", `/chat/sessions/${id}/messages`, {
    text: "Make a to-do", model: "custom/unavailable", effort: "high", context: { page: "today" },
  }, 202);
  let stream = "";
  while (!stream.includes('"type":"done"')) {
    const part = await reader.read();
    assert.ok(!part.done, "Chat stream ended without completing");
    stream += part.value;
    assert.ok(!stream.includes('"type":"error"'), stream);
  }
  const emitted = stream.split("\n").filter((line) => line.startsWith("data: ")).map((line) => JSON.parse(line.slice(6)));
  const changes = emitted.filter(({ type }) => type === "change");
  assert.equal(changes.length, 1);
  assert.equal(changes[0].session_id, id);
  assert.equal(changes[0].activity.actor, "brain");
  assert.equal(emitted.filter(({ type }) => type === "delta").map(({ text }) => text).join(""), "Created the to-do.");
  assert.deepEqual(requests.map(({ model: name }) => name), ["unavailable", "fixture/model", "fixture/model"]);
  const [todo] = await request("GET", "/todos");
  assert.equal(todo.title, "Built-in smoke to-do");
  await request("POST", `/activity/${changes[0].activity.id}/undo`);
  assert.deepEqual(await request("GET", "/todos"), []);
  await reader.cancel();
  reader = undefined;
  await api.close();
  api = await startServer(config, logger);
  const history = await request("GET", `/chat/sessions/${id}/messages`);
  assert.deepEqual(history.map(({ text }) => text), ["Make a to-do", "Created the to-do."]);
  assert.deepEqual(failure, []);
  console.log(`Built-in HTTP smoke passed (${count} real HTTP requests, ${requests.length} simulated model requests, restart checked).`);
} finally {
  await reader?.cancel().catch(() => {});
  await api?.close();
  model.closeAllConnections();
  await new Promise((resolve) => model.close(resolve));
  rmSync(root, { recursive: true, force: true });
}
