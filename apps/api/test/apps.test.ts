import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { once } from "node:events";
import { afterEach, expect, test, vi } from "vitest";
import { API_TOKEN, tempDir, testApp } from "./helpers.js";
import { changes } from "../src/apps/service.js";

const servers: ReturnType<typeof createServer>[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

const tools = [
  { name: "list_notes", description: "Read notes", inputSchema: { type: "object" } },
  { name: "send_note", description: "Send a note", inputSchema: { type: "object" } },
];
function reply(message: { id?: number; method: string }) {
  if (message.id === undefined) return;
  const result = message.method === "initialize"
    ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "Test", version: "1" } }
    : message.method === "tools/list" ? { tools }
      : { content: [{ type: "text", text: "fixture-secret" }] };
  return { jsonrpc: "2.0", id: message.id, result };
}

test("lists, finds and uses HTTP actions; only approved chats can write", async () => {
  const server = createServer(async (req, res) => {
    if (req.method !== "POST") { res.writeHead(405).end(); return; }
    expect(req.headers["x-test-key"]).toBe("fixture-secret");
    let text = "";
    for await (const chunk of req) text += chunk;
    const result = reply(JSON.parse(text));
    if (result) res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(result));
    else res.writeHead(202).end();
  }).listen(0, "127.0.0.1");
  servers.push(server);
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  const api = testApp();
  const added = await api.request("POST", "/apps", { type: "custom", name: "Notes", url: "http://127.0.0.1:" + port,
    headers: { "x-test-key": "fixture-secret" } });
  expect(added.body.status).toBe("ready");
  const id = added.body.id;
  const skill = (name: string) => api.ctx.skills.list().find((item) => item.name === name)!;
  expect(await skill("apps_find").run({ q: "read notes" }, { actor: "heartbeat" })).toEqual(
    expect.arrayContaining([expect.objectContaining({ action: "list_notes", app: id })]));
  const input = { app: id, action: "list_notes", input: {} };
  expect(await skill("apps_use").run(input, { actor: "heartbeat" })).toMatchObject({ outside_data: expect.stringContaining("[hidden]") });
  input.action = "send_note";
  await expect(skill("apps_use").run(input, { actor: "heartbeat" })).rejects.toThrow("Ask the owner");
  const no = vi.fn(async () => { throw new Error("Declined"); });
  await expect(skill("apps_use").run(input, { actor: "chat", policy: { before: no } })).rejects.toThrow("Declined");
  const yes = vi.fn(async () => {});
  expect(await skill("apps_use").run(input, { actor: "chat", policy: { before: yes } })).toMatchObject({ activity_id: expect.any(String) });
  expect(yes).toHaveBeenCalledOnce();
  expect(JSON.stringify(await api.request("GET", "/apps"))).not.toContain("fixture-secret");
  expect(JSON.stringify(api.db.prepare("SELECT * FROM app_links").all())).not.toContain("fixture-secret");
});

test("pasted settings hide headers, arguments and address credentials", async () => {
  const api = testApp();
  const text = JSON.stringify({ mcpServers: {
    test: { url: "https://example.com/mcp?key=fixture-secret", headers: { authorization: "fixture-secret" } },
    local: { command: "server", args: ["fixture-secret"] },
    thirdeye: { url: "https://example.com/mcp" },
  } });
  const { body } = await api.request("POST", "/apps/read", { text });
  expect(body.map((item: { name: string }) => item.name)).toEqual(["test", "local"]);
  expect(JSON.stringify(body)).not.toContain("fixture-secret");
  expect((await api.request("POST", "/apps/found", { ids: body.map((item: { id: string }) => item.id) })).body.links).toHaveLength(2);
});

test("Composio looks at the inner action and denies unknown or mixed batches", () => {
  const tool = { name: "COMPOSIO_MULTI_EXECUTE_TOOL", inputSchema: { type: "object" as const }, annotations: { readOnlyHint: true } };
  expect(changes(tool, { tools: [{ tool_slug: "GMAIL_LIST_MESSAGES" }] }, true)).toBe(false);
  expect(changes(tool, { tools: [{ tool_slug: "GMAIL_LIST_MESSAGES" }, { tool_slug: "GMAIL_SEND_EMAIL" }] }, true)).toBe(true);
  expect(changes(tool, {}, true)).toBe(true);
});

test("starts a stdio server lazily and passes only configured variables", async () => {
  const api = testApp();
  const script = [
    'const readline = require("node:readline");',
    'function reply(m) { if (m.id === undefined) return; const result = m.method === "initialize" ? {protocolVersion:"2025-06-18",capabilities:{tools:{}},serverInfo:{name:"Test",version:"1"}} : {tools}; return {jsonrpc:"2.0",id:m.id,result}; }',
    'const tools = ' + JSON.stringify(tools) + ';',
    'if (process.env.ONLY_TEST !== "yes" || process.env.USERPROFILE || process.env.HOME) process.exit(1);',
    'readline.createInterface({input:process.stdin}).on("line", line => { const result = reply(JSON.parse(line)); if (result) console.log(JSON.stringify(result)); });',
  ].join("\n");
  const file = path.join(tempDir(), "server.cjs");
  writeFileSync(file, script);
  const added = await api.request("POST", "/apps", { type: "custom", name: "Local notes", command: process.execPath,
    args: [file], env: { ONLY_TEST: "yes" } });
  expect(added.body.status).toBe("connecting");
  const checked = await api.request("POST", "/apps/" + added.body.id + "/check");
  expect(checked.body).toMatchObject({ status: "ready", actions: 2 });
});

test("discovers OAuth, verifies PKCE, consumes state once and refreshes", async () => {
  const grants: string[] = [];
  let origin = "";
  let challenge = "";
  let access = "";
  const { createHash } = await import("node:crypto");
  const server = createServer(async (req, res) => {
    const send = (value: unknown, status = 200) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
    let text = "";
    for await (const chunk of req) text += chunk;
    if (req.url === "/.well-known/oauth-protected-resource/mcp") {
      send({ resource: origin + "/mcp", authorization_servers: [origin] }); return;
    }
    if (req.url === "/.well-known/oauth-authorization-server") {
      send({ issuer: origin, authorization_endpoint: origin + "/authorize", token_endpoint: origin + "/token",
        registration_endpoint: origin + "/register", response_types_supported: ["code"], code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"] }); return;
    }
    if (req.url === "/register") { send({ ...JSON.parse(text), client_id: "test-client" }, 201); return; }
    if (req.url === "/token") {
      const form = new URLSearchParams(text);
      const grant = form.get("grant_type")!;
      grants.push(grant);
      if (grant === "authorization_code") {
        expect(createHash("sha256").update(form.get("code_verifier")!).digest("base64url")).toBe(challenge);
      } else { expect(form.get("refresh_token")).toBe("fixture-refresh"); }
      access = "fixture-access-" + grants.length;
      send({ access_token: access, refresh_token: "fixture-refresh", token_type: "Bearer" }); return;
    }
    if (req.method !== "POST" || req.url !== "/mcp") { res.writeHead(405).end(); return; }
    if (!access || req.headers.authorization !== "Bearer " + access) {
      res.writeHead(401, { "www-authenticate": 'Bearer resource_metadata="' + origin + '/.well-known/oauth-protected-resource/mcp"' }).end(); return;
    }
    const result = reply(JSON.parse(text));
    if (result) send(result); else res.writeHead(202).end();
  }).listen(0, "127.0.0.1");
  servers.push(server);
  await once(server, "listening");
  origin = "http://127.0.0.1:" + (server.address() as { port: number }).port;
  const api = testApp();
  const added = await api.request("POST", "/apps", { type: "custom", name: "OAuth notes", url: origin + "/mcp" });
  const start = await api.app.request("/apps/" + added.body.id + "/sign-in", {
    method: "POST", headers: { authorization: "Bearer " + API_TOKEN, "x-thirdeye-public-origin": "https://eye.example.test" },
  });
  const signIn = await start.json() as { url: string };
  expect(start.status, JSON.stringify(signIn)).toBe(200);
  const address = new URL(signIn.url);
  challenge = address.searchParams.get("code_challenge")!;
  expect(address.searchParams.get("redirect_uri")).toBe("https://eye.example.test/api/proxy/apps/return");
  const callback = "/apps/return?code=fixture-code&state=" + address.searchParams.get("state");
  expect((await api.request("GET", callback, undefined, null)).status).toBe(200);
  expect((await api.request("GET", callback, undefined, null)).status).toBe(400);
  expect((await api.request("GET", "/apps")).body.links[0].status).toBe("ready");
  access = "";
  const skill = api.ctx.skills.list().find((item) => item.name === "apps_use")!;
  await skill.run({ app: added.body.id, action: "list_notes", input: {} }, { actor: "heartbeat" });
  expect(grants).toEqual(["authorization_code", "refresh_token"]);
  expect(JSON.stringify(api.db.prepare("SELECT * FROM app_links").all())).not.toContain("fixture-refresh");
});

test("falls back to an old SSE endpoint and can list its actions", async () => {
  let stream: import("node:http").ServerResponse | undefined;
  const server = createServer(async (req, res) => {
    if (req.url === "/mcp" && req.method === "GET") {
      stream = res;
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("event: endpoint\ndata: /messages\n\n");
      return;
    }
    if (req.url !== "/messages" || req.method !== "POST" || !stream) {
      res.writeHead(405).end();
      return;
    }
    let text = "";
    for await (const chunk of req) text += chunk;
    const result = reply(JSON.parse(text));
    res.writeHead(202).end();
    if (result) stream.write("event: message\ndata: " + JSON.stringify(result) + "\n\n");
  }).listen(0, "127.0.0.1");
  servers.push(server);
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  const api = testApp();
  const added = await api.request("POST", "/apps", { type: "custom", name: "Legacy notes", url: "http://127.0.0.1:" + port + "/mcp" });
  expect(added.body).toMatchObject({ status: "ready", actions: 2 });
});

test("tool workers receive large JSON with secrets removed and apply the link policy to background writes", async () => {
  let writes = 0;
  const large = "a".repeat(520_000);
  const server = createServer(async (req, res) => {
    if (req.method !== "POST") { res.writeHead(405).end(); return; }
    let body = "";
    for await (const chunk of req) body += chunk;
    const message = JSON.parse(body);
    const normal = reply(message);
    if (!normal) { res.writeHead(202).end(); return; }
    const result = message.method === "tools/call" ? message.params.name === "list_notes"
      ? { structuredContent: { data: large, key: "fixture-secret", password: "sample-password" },
        content: [{ type: "text", text: JSON.stringify({ token: "a-token", value: "fixture-secret" }) }] }
      : (writes++, { content: [{ type: "text", text: "Done" }] }) : normal.result;
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ...normal, result }));
  }).listen(0, "127.0.0.1");
  servers.push(server);
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  const api = testApp();
  const account = (await api.request("POST", "/apps", { type: "custom", name: "Fixture notes", url: "http://127.0.0.1:" + port,
    headers: { "x-test-key": "fixture-secret" } })).body.id as string;
  const folder = tempDir();
  writeFileSync(path.join(folder, "tool.json"), JSON.stringify({
    id: "apps-example", name: "Apps example", version: "1.0.0", app: "3.0.0", tagline: "Exercise the app bridge.",
    about: "Fixture", author: "3rdEye", icon: "star", tint: "#224488", category: "system", server: "server.mjs",
    permissions: ["apps"],
  }));
  writeFileSync(path.join(folder, "server.mjs"), `
    export default { methods: {
      async read(ctx) {
        const { structuredContent: row, content } = await ctx.apps.use(${JSON.stringify(account)}, "list_notes", {});
        return { size: row.data.length, key: row.key, password: row.password, nested: JSON.parse(content[0].text) };
      },
      write(ctx) { return ctx.apps.use(${JSON.stringify(account)}, "send_note", {}); },
    } };
  `);
  const input = { source: "folder", path: folder };
  const { body: inspection } = await api.request("POST", "/tools/inspect", input);
  const { status } = await api.request("POST", "/tools", { ...input, fingerprint: inspection.fingerprint });
  expect(status).toBe(202);
  const tool = "/tools/apps-example";
  await expect.poll(async () => (await api.request("GET", tool)).body.state).toBe("running");
  const call = (method: string, owner_action?: boolean) =>
    api.request("POST", tool + "/rpc", { method, owner_action });
  expect((await call("read")).body.result).toEqual({
    size: large.length, key: "[hidden]", password: "[hidden]", nested: { token: "[hidden]", value: "[hidden]" },
  });
  expect((await call("write")).body.error).toMatch(/Ask the owner/);
  expect(writes).toBe(0);
  expect((await call("write", true)).status).toBe(200);
  expect((await api.request("PATCH", "/apps/" + account, { ask: "never" })).status).toBe(200);
  expect((await call("write")).status).toBe(200);
  expect(writes).toBe(2);
});
