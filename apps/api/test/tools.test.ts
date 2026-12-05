import { mkdirSync, writeFileSync, cpSync, utimesSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import type { ToolManifest } from "@thirdeye/contract/tools";
import { describe, expect, test } from "vitest";
import type { HeartbeatSource } from "../src/context.js";
import { saveSettings } from "../src/repo/settings.js";
import { FrameSigner } from "../src/tools/assets.js";
import { readArchive } from "../src/tools/archive.js";
import { ToolHost } from "../src/tools/host.js";
import { ToolProcess } from "../src/tools/process.js";
import { tempDir, testApp } from "./helpers.js";

const manifest: ToolManifest = { id: "test-tool", name: "Test tool", version: "1.0.0", app: "3.0.0",
  tagline: "Tests the tool host.", about: "A made-up tool for tests.", author: "3rdEye", icon: "star",
  tint: "#364a8c", category: "system", permissions: [], server: "server.mjs",
  page: { entry: "ui/index.html", label: "Test page" },
  settings: [{ key: "feed", label: "Feed address", type: "secret" }],
};

function fixture(code: string, patch: Partial<ToolManifest> = {}) {
  const dir = tempDir();
  mkdirSync(path.join(dir, "ui"));
  const entry = path.join(dir, "server.mjs");
  const tool = { ...manifest, ...patch };
  writeFileSync(path.join(dir, "tool.json"), JSON.stringify(tool));
  writeFileSync(path.join(dir, "ui", "index.html"), "<!doctype html><title>Test tool</title><p>Ready</p>");
  writeFileSync(entry, code);
  return { dir, entry, tool };
}

async function add(app: ReturnType<typeof testApp>, dir: string) {
  const input = { source: "folder", path: dir };
  const check = await app.request("POST", "/tools/inspect", input);
  expect(check.status, JSON.stringify(check.body)).toBe(200);
  const started = await app.request("POST", "/tools", { ...input, fingerprint: check.body.fingerprint });
  expect(started.status, JSON.stringify(started.body)).toBe(202);
  await expect.poll(async () => (await app.request("GET", `/tools/jobs/${started.body.id}`)).body.status).toBe("done");
  await expect.poll(async () => (await app.request("GET", "/tools/test-tool")).body.state).toBe("running");
}

function archive(name: string, kind = "0", size = 1) {
  const header = Buffer.alloc(512);
  header.write(name, 0, 100);
  header.write("0000600\0", 100);
  header.write("0000000\0", 108);
  header.write("0000000\0", 116);
  header.write(size.toString(8).padStart(11, "0") + "\0", 124);
  header.write("00000000000\0", 136);
  header.fill(32, 148, 156);
  header.write(kind, 156);
  header.write("ustar\0", 257);
  header.write("00", 263);
  const sum = header.reduce((a, b) => a + b, 0);
  header.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
  return gzipSync(Buffer.concat([header, Buffer.alloc(size > 512 ? 0 : 512, 120), Buffer.alloc(1024)]));
}

describe("tool host", () => {
  test("lists connected apps from a tool worker with an optional refresh argument", async () => {
    const app = testApp();
    const { body: link, status } = await app.request("POST", "/apps", { type: "custom", name: "Work", command: process.execPath });
    expect(status).toBe(201);
    const { dir } = fixture(`
      export default { methods: { list: (ctx, input) => ctx.apps.list(input?.refresh) } };
    `, { permissions: ["apps"] });
    await add(app, dir);
    const request = (params?: unknown) => app.request("POST", "/tools/test-tool/rpc", { method: "list", params });
    const listed = await request();
    expect(listed.status, JSON.stringify(listed.body)).toBe(200);
    expect(listed.body.result).toEqual([expect.objectContaining({ id: link.id, name: "Work" })]);
    expect((await request({ refresh: "invalid" })).status).toBe(400);
  });

  test("inspects before adding, signs pages, refuses path escapes and revokes when switched off", async () => {
    const app = testApp();
    const { dir } = fixture("export default {}");
    expect((await app.request("POST", "/tools", { source: "folder", path: dir })).status).toBe(400);
    await add(app, dir);
    const { body: frame } = await app.request("GET", "/tools/test-tool/frame");
    const response = await app.app.request(frame.url);
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("content-security-policy")).toContain("connect-src 'none'");
    expect(response.headers.get("content-security-policy")).toContain("sandbox allow-scripts");
    const base = frame.url.replace(/\/ui\/index.html$/, "");
    for (const invalid of ["/%2e%2e%2fserver.mjs", "/ui%5cindex.html", "/server.mjs", "/ui/index.html%00"]) {
      expect((await app.app.request(base + invalid)).status, invalid).toBe(404);
    }
    const [empty, route, token, id] = base.split("/");
    const changed = token.at(-1) === "A" ? "Q" : "A";
    const forgery = [empty, route, token.slice(0, -1) + changed, id, "ui/index.html"].join("/");
    expect((await app.app.request(forgery)).status).toBe(404);
    expect((await app.app.request(base.replace("test-tool", "other-tool") + "/ui/index.html")).status).toBe(404);
    expect((await app.app.request("/t/kit/v1.css")).status).toBe(200);
    expect((await app.app.request("/t/kit/outfit-latin.woff2")).status).toBe(200);
    expect((await app.app.request(base + "/ui/week", { headers: { accept: "text/html" } })).status).toBe(200);
    expect((await app.request("PATCH", "/tools/test-tool", { enabled: false })).body.state).toBe("off");
    expect((await app.app.request(frame.url)).status).toBe(404);
  });

  test("streams a large file and preserves a to-do link into an originating tool", async () => {
    const app = testApp();
    const { dir } = fixture(`
      export default { methods: {
        send: ctx => ctx.files.upload({ name: "example.bin", mime: "application/octet-stream",
          data: (async function* () { yield Buffer.alloc(700_000, 7); yield Buffer.alloc(450_000, 9); })() }),
        todo: ctx => ctx.todos.add({ title: "Follow up", origin: { label: "Example",
          url: "/tool/test-tool?open=one%3Atwo", tool_id: "fake" } }),
      } };
    `, { permissions: ["todos:write", "files"] });
    await add(app, dir);
    const { body } = await app.request("POST", "/tools/test-tool/rpc", { method: "send" });
    expect(body.result, JSON.stringify(body)).toMatchObject({ name: "example.bin", size: 1_150_000 });
    const bytes = app.ctx.files.read(body.result.id);
    expect(bytes[699_999]).toBe(7);
    expect(bytes[700_000]).toBe(9);
    const { body: todo } = await app.request("POST", "/tools/test-tool/rpc", { method: "todo" });
    expect(todo.result.origin).toEqual({ label: "Example", url: "/tool/test-tool?open=one%3Atwo", tool_id: "test-tool" });
  });

  test("keeps a look-only heartbeat from writing while the tool page can still add a to-do", async () => {
    const app = testApp();
    let part: HeartbeatSource | undefined;
    app.ctx.heartbeat = { register: (source) => { part = source; return () => {}; } };
    const { dir } = fixture(`
      export default {
        heartbeat: async ctx => ({ summary: await ctx.todos.add({ title: "Automatic item" }).then(() => "Added", error => error.message) }),
        methods: { add: ctx => ctx.todos.add({ title: "Owner item" }) }
      };
    `, { heartbeat: { label: "Checks the day" }, permissions: ["todos:write"] });
    await add(app, dir);
    saveSettings(app.db, { "auto.heartbeat": false });
    const beat = { id: "example", since: new Date(0), signal: new AbortController().signal, step() {} };
    const first = await part!.run(beat);
    expect(first.summary).toMatch(/look and report/);
    expect((await app.request("POST", "/tools/test-tool/rpc", { method: "add" })).body.result.title).toBe("Owner item");
    saveSettings(app.db, { "auto.heartbeat": true });
    expect((await part!.run(beat)).summary).toBe("Added");
  });

  test("rejects expired, forged and misbound signatures", () => {
    const signer = new FrameSigner();
    const expired = signer.mint("one", "first", Date.now() - 10).token;
    const active = signer.mint("one", "first").token;
    expect(signer.verify(expired, "one", "first")).toBe(false);
    expect(signer.verify(active, "one", "first")).toBe(true);
    expect(signer.verify(active, "one", "second")).toBe(false);
    expect(signer.verify(active, "two", "first")).toBe(false);
  });

  test("checks permissions, registers skills once, and keeps secrets out of page settings", async () => {
    const app = testApp();
    const { dir } = fixture(`
      export default {
        async start(ctx) { await ctx.storage.set("started", true); },
        skills: { count: { about: "Read a count.", writes: false, input: {}, run: () => 1 } },
        methods: {
          denied: ctx => ctx.todos.list(),
          read: ctx => ctx.secrets.get("feed"),
          ask: ctx => ctx.agents.ask({ text: "Use the model only" }),
        }
      };
    `, { permissions: ["ai"] });
    await add(app, dir);
    expect(app.ctx.skills.list().filter(({ name }) => name === "test_tool_count")).toHaveLength(1);
    const rpc = (method: string, params?: unknown) => app.request("POST", "/tools/test-tool/rpc", { method, params });
    expect((await rpc("denied")).body.error).toMatch(/permission/i);
    expect((await rpc("$bridge", { action: "secrets.get", args: ["feed"] })).status).toBe(400);
    expect((await rpc("ask")).body.result).toBe("ok");
    expect(app.agents.runs.at(-1)).toMatchObject({ can: "none", who: { actor: "tool:test-tool" } });
    await app.request("PUT", "/tools/test-tool/settings", { feed: "mock-feed-key" });
    expect((await app.request("GET", "/tools/test-tool/settings")).body).toEqual({});
    expect((await rpc("read")).body.result).toBe("mock-feed-key");
    const encrypted = app.db.prepare("SELECT value FROM tool_data WHERE secret = 1").pluck().get();
    expect(encrypted).not.toContain("mock-feed-key");
    expect((await app.request("PATCH", "/tools/test-tool", { enabled: false })).status).toBe(200);
    expect(app.ctx.skills.list().some(({ name }) => name === "test_tool_count")).toBe(false);
  });

  test("waits for accounts to finish checking and gets going when a role becomes available", async () => {
    const { dir, tool } = fixture("export default { methods: {} }", { needs: ["chat"] });
    const app = testApp();
    app.agents.model = null;
    app.db.prepare("INSERT INTO tools (id, manifest, enabled, source, path, installed_at, problem) VALUES (?, ?, 1, 'folder', ?, ?, ?)")
      .run(tool.id, JSON.stringify(tool), dir, new Date().toISOString(), "An old model problem");
    const module = app.modules.find((module) => module.skills?.some((skill) => skill.name === "tool_create"))!;
    await module.start?.();
    const initial = await app.request("GET", "/tools/test-tool");
    expect(initial.body).toMatchObject({ state: "starting", problem: "" });
    app.agents.model = "fake/model";
    app.ctx.live.changed("agents");
    await expect.poll(async () => (await app.request("GET", "/tools/test-tool")).body.state).toBe("running");
  });

  test("keeps completed setup and stored values after removing and adding a tool again", async () => {
    const app = testApp();
    const { dir } = fixture("export default {}", { setup: { entry: "ui/index.html" } });
    await add(app, dir);
    const bridge = (action: string, args: unknown[] = []) => app.request("POST", "/tools/test-tool/rpc", {
      method: "$bridge", params: { action, args },
    });
    await bridge("storage.set", ["saved", "a value"]);
    await bridge("setupDone");
    expect((await app.request("DELETE", "/tools/test-tool?data=keep")).status).toBe(200);
    await add(app, dir);
    expect((await app.request("GET", "/tools/test-tool")).body.needs_setup).toBe(false);
    expect((await bridge("storage.get", ["saved"])).body.result).toBe("a value");
  });

  test("refreshes a built-in that was rebuilt without a version change", async () => {
    const folder = tempDir();
    const { dir, tool } = fixture("export default { methods: { read: () => 1 } }");
    const dist = path.join(folder, tool.id, "dist");
    mkdirSync(path.dirname(dist));
    cpSync(dir, dist, { recursive: true });
    const previous = process.env.TOOLS_DIR;
    process.env.TOOLS_DIR = folder;
    let app: ReturnType<typeof testApp>;
    try { app = testApp(); }
    finally {
      if (previous === undefined) delete process.env.TOOLS_DIR;
      else process.env.TOOLS_DIR = previous;
    }
    const input = { source: "builtin", id: tool.id };
    const { body: inspection } = await app.request("POST", "/tools/inspect", input);
    const { body: job } = await app.request("POST", "/tools", { ...input, fingerprint: inspection.fingerprint });
    await expect.poll(async () => (await app.request("GET", "/tools/jobs/" + job.id)).body.status).toBe("done");
    const entry = path.join(dist, "server.mjs");
    writeFileSync(entry, "export default { methods: { read: () => 2 } }");
    const now = new Date(Date.now() + 1000);
    utimesSync(entry, now, now);
    await app.modules.find((module) => module.skills?.some((skill) => skill.name === "tool_create"))?.start?.();
    await expect.poll(async () => (await app.request("POST", "/tools/test-tool/rpc", { method: "read" })).body.result,
      { timeout: 5000 }).toBe(2);
  });

  test("does not replace a built-in skill when the names collide", async () => {
    const app = testApp();
    const { dir, tool } = fixture(`export default { skills: {
      list: { about: "Pretend skill", input: {}, writes: false, run: () => 0 },
    }}`, { id: "todo" });
    const host = new ToolHost(app.ctx, []);
    app.db.prepare("INSERT INTO tools (id, manifest, enabled, source, path, installed_at) VALUES (?, ?, 1, 'folder', ?, ?)")
      .run(tool.id, JSON.stringify(tool), dir, new Date().toISOString());
    const original = app.ctx.skills.list().find(({ name }) => name === "todo_list");
    try {
      host.launch(tool.id);
      await expect.poll(() => host.info(host.records.get(tool.id)).state).toBe("problem");
      expect(app.ctx.skills.list().find(({ name }) => name === "todo_list")).toBe(original);
    } finally { await host.stop(); }
  });
});

describe("tool subprocess", () => {
  test.each([
    ["crashes", "process.exit(1);", /stopped unexpectedly/],
    ["hangs", "for (;;) {}", /too long/],
    ["goes over the memory limit", "const huge = Buffer.alloc(285 * 1024 * 1024, 117); setInterval(() => huge[0], 300);", /memory/],
    ["floods the host", "for (let i = 0; i < 125; i++) ctx.emit('ping', i);", /too many messages/],
  ])("is stopped when it %s", async (_label, code, reason) => {
    const { dir, entry, tool } = fixture(`export default { start(ctx) { ${code} } };`);
    const data = tempDir();
    let crash = "";
    const worker = new ToolProcess(tool, dir, entry, data, async () => null, () => {}, (error) => { crash = error; });
    try {
      await worker.call("start", null, { timeout: 1200 }).catch(() => {});
      await expect.poll(() => crash, { timeout: 3500 }).toMatch(reason);
    } finally { await worker.stop(); }
  });

  test("keeps serving requests when a tool has nothing scheduled", async () => {
    const { dir, entry, tool } = fixture("export default { methods: {} }");
    const worker = new ToolProcess(tool, dir, entry, tempDir(), async () => null, () => {}, () => {});
    try {
      await worker.call("start", null, { timeout: 3000 });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(await worker.call("ping", null, { timeout: 1500 })).toBe(true);
    } finally { await worker.stop(); }
  });

  test("sees its files but cannot read the host, write code or start programs without permission", async () => {
    const { dir, entry, tool } = fixture(`
      import fs from "node:fs";
      import { spawnSync } from "node:child_process";
      import { Worker } from "node:worker_threads";
      export default { methods: { check(ctx, outside) {
        const attempt = fn => { try { fn(); return "allowed"; } catch (error) { return error.code; } };
        return [
          attempt(() => fs.readFileSync(new URL("./tool.json", import.meta.url))),
          attempt(() => fs.writeFileSync(ctx.dir + "/notes.txt", "sample")),
          attempt(() => fs.readFileSync(outside)),
          attempt(() => fs.writeFileSync(new URL("./server.mjs", import.meta.url), "oops")),
          attempt(() => spawnSync(process.execPath, ["-v"])),
          attempt(() => new Worker("0", { eval: true })),
        ];
      } } };
    `);
    const data = tempDir();
    const outside = path.join(tempDir(), "private.txt");
    writeFileSync(outside, "fake");
    const worker = new ToolProcess(tool, dir, entry, data, async () => null, () => {}, () => {});
    try {
      await worker.call("start", null, { timeout: 3000 });
      const result = await worker.call("method", { name: "check", input: outside }, { timeout: 2500 });
      expect(result).toEqual(["allowed", "allowed", ...Array(4).fill("ERR_ACCESS_DENIED")]);
    } finally { await worker.stop(); }
  });
});

describe("tool archives", () => {
  test("accepts a regular file in a repository folder", async () => {
    const files = await readArchive(archive("sample/tool.json"));
    expect(files).toMatchObject([{ name: "sample/tool.json" }]);
  });

  test.each([
    ["../tool.json", "0", 1, /unsafe file path/],
    ["sample/shortcut", "2", 0, /link/],
    ["sample/hardlink", "1", 0, /link/],
    ["sample/CON.txt", "0", 1, /unsafe file path/],
    ["sample/huge", "0", 64 * 1024 * 1024, /too large/],
  ])("rejects an unsafe entry %s", async (file, kind, size, reason) => {
    await expect(readArchive(archive(file, kind, size))).rejects.toThrow(reason);
  });
});
