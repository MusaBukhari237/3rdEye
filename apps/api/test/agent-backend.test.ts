import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AcpPool } from "../src/agents/acp.js";
import { cliModels, httpSkills, promptAcp, sessionParams } from "../src/agents/acp-turn.js";
import { Connections } from "../src/agents/connect.js";
import { retryTime } from "../src/agents/errors.js";
import { findJson } from "../src/agents/json.js";
import { cliEnv } from "../src/agents/programs.js";
import { lanAddress, passwordIsSet, tunnelAddress } from "../src/agents/remote.js";
import { Agents } from "../src/agents/service.js";
import { turnParts, type Turn } from "../src/agents/turn.js";
import { Skills } from "../src/core/skills.js";
import { SecretStore } from "../src/secrets.js";
import { tempDir, testApp } from "./helpers.js";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("ACP turns", () => {
  it("isolates skills by turn, forwards images, asks, resumes, and stops a stuck agent", async () => {
    const { ctx } = testApp();
    (ctx.skills as Skills).url = "http://127.0.0.1:1/mcp";
    const command = { file: process.execPath, args: [path.join(import.meta.dirname, "fake-acp.mjs")] };
    const file = await ctx.files.save({ data: Buffer.from([1, 2, 3]), name: "fixture.png", mime: "image/png" });
    let pool = new AcpPool(1, 250);
    const base: Turn = { role: "chat", can: "none", prompt: "", who: { actor: "chat" }, access: "ask" };
    const run = (next: Partial<Turn>, signal = AbortSignal.timeout(5000)) => {
      const input = { ...base, ...next };
      const parts = turnParts(ctx, input, signal);
      return pool.use("fake", input.can, command, process.env, signal, async (acp, init) => {
        return promptAcp(acp, init, ctx, "codex", "gpt-6-luna", "low", ctx.config.dataDir, "Standing rules", input, parts, signal);
      });
    };
    try {
      let id = "";
      const reply = await run({ prompt: [{ type: "text", text: "Hello" }, { type: "file", file }], onSession: (value) => { id = value; } });
      expect(reply).toBe("Standing rules||true|" + id);
      const skill = await run({ can: "thirdeye", prompt: "Hello" });
      expect(skill).toContain("|3rdeye|false|");
      const ask = vi.fn(async () => "allow");
      expect(await run({ can: "full", prompt: "ask", ask })).toBe("allow");
      expect(ask).toHaveBeenCalledOnce();
      await pool.stop();
      pool = new AcpPool(1, 250);
      const resumed = await run({ resume: id, history: "Must not replay", prompt: "Hello" });
      expect(resumed).toBe("Standing rules||false|" + id);
      await expect(run({ prompt: "wait" }, AbortSignal.timeout(500))).rejects.toMatchObject({ name: "TimeoutError" });
    } finally { await pool.stop(); }
  });

  it("passes approval settings and one app connection to Grok, and detects when an adapter lacks HTTP tools", () => {
    const init = { agentCapabilities: { mcpCapabilities: { sse: true } } };
    expect(httpSkills(init)).toBe(false);
    const params = sessionParams("scratch", "grok", { can: "full", access: "ask" }, "Rules", { url: "http://localhost/mcp", token: "fake-token" });
    expect(params).toMatchObject({ _meta: { yoloMode: false, autoMode: false, rules: "Rules" }, mcpServers: [{ name: "3rdeye", type: "http" }] });
    expect(sessionParams("scratch", "grok", { can: "full", access: "full" }, "")._meta).toMatchObject({ yoloMode: true });
  });

  it("folds ACP effort pairs and checks media capabilities", () => {
    const models = cliModels("codex", "codex", { agentCapabilities: { promptCapabilities: { image: true } } }, { sessionId: "test", models: {
      currentModelId: "gpt-6-luna[high]", availableModels: [
        { modelId: "gpt-6-luna[low]", name: "Luna (low)" }, { modelId: "gpt-6-luna[high]", name: "Luna (high)" },
      ],
    } });
    expect(models).toMatchObject([{ name: "Luna", efforts: ["low", "high"], default_effort: "high", caps: { image: true, audio: false, video: false } }]);
  });
});

describe("account choice and failures", () => {
  it("keeps custom accounts separate, falls back once, and shows the reset time", async () => {
    const { ctx } = testApp();
    const agents = new Agents(ctx, false);
    const fetcher = vi.fn(async (url: string) => {
      const target = new URL(url);
      if (target.pathname.endsWith("/models")) return Response.json({ data: [{ id: "test-model" }] });
      if (target.hostname === "first.test") return new Response(null, { status: 429, headers: { "Retry-After": "3600" } });
      return Response.json({ choices: [{ message: { content: "Finished" }, finish_reason: "stop" }] });
    });
    vi.stubGlobal("fetch", fetcher);
    try {
      const first = agents.add("custom", { label: "First", base_url: "https://first.test", key: "fake-key-first" });
      const second = agents.add("custom", { label: "Second", base_url: "https://second.test", key: "fake-key-second" });
      await vi.waitFor(async () => expect((await agents.state()).models).toHaveLength(2));
      const selected = first.id + "/test-model";
      const output = await agents.run({ role: "chat", model: selected, can: "none", who: { actor: "test-fallback" }, prompt: "Hello" });
      expect(output.model).toBe(second.id + "/test-model");
      expect(output.parts[0]).toMatchObject({ type: "text", text: expect.stringMatching(/^First reached its limit until .*\. Second answered\.$/) });
      expect(output.text).toBe("Finished");
      const state = await agents.state();
      expect(state.connections.find((item) => item.id === first.id)).toMatchObject({ retry_at: expect.stringMatching(/Z$/) });
      expect(state.roles.chat.model).toBe(second.id + "/test-model");
      expect(JSON.stringify(state)).not.toContain("fake-key-");
    } finally { await agents.stop(); }
  });

  it("continues after a streamed usage limit without sending the same change twice", async () => {
    const { ctx, request } = testApp();
    const agents = new Agents(ctx, false);
    let firstTurns = 0;
    let secondTurns = 0;
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      const target = new URL(url);
      if (target.pathname.endsWith("/models")) return Response.json({ data: [{ id: "test-model" }] });
      const payload = JSON.parse(String(init?.body));
      if (target.hostname === "first.test") {
        if (++firstTurns === 1) return Response.json({ choices: [{ message: { tool_calls: [{
          id: "call_add", type: "function", function: { name: "todo_add", arguments: '{"title":"One scratch to-do"}' },
        }] }, finish_reason: "tool_calls" }] });
        return new Response('data: {"error":{"code":429,"message":"Usage limit, try again in 5 minutes"}}\n\n', {
          headers: { "content-type": "text/event-stream" },
        });
      }
      secondTurns++;
      expect(payload.tools).toBeUndefined();
      expect(JSON.stringify(payload.messages)).toContain("Added");
      return Response.json({ choices: [{ message: { content: "Saved your to-do." }, finish_reason: "stop" }] });
    });
    vi.stubGlobal("fetch", fetcher);
    try {
      const first = agents.add("custom", { label: "First", base_url: "https://first.test" });
      const second = agents.add("custom", { label: "Second", base_url: "https://second.test" });
      await vi.waitFor(async () => expect((await agents.state()).models).toHaveLength(2));
      await agents.setRole("fallback", second.id + "/test-model");
      const output = await agents.run({ role: "chat", model: first.id + "/test-model", can: "thirdeye", access: "ask",
        who: { actor: "chat", session_id: "scratch" }, prompt: "Add one scratch to-do" });
      expect(output.text).toBe("Saved your to-do.");
      expect(output.parts.filter((part) => part.type === "text" && part.text.includes("reached its limit"))).toHaveLength(1);
      expect((await request("GET", "/todos")).body.filter((todo: { title: string }) => todo.title === "One scratch to-do")).toHaveLength(1);
      expect([firstTurns, secondTurns]).toEqual([2, 1]);
    } finally { await agents.stop(); }
  });

  it("checks the OpenRouter key, lists its models and runs the selected model", async () => {
    const { ctx } = testApp();
    const agents = new Agents(ctx, false);
    const endpoints: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const { pathname, search } = new URL(url);
      endpoints.push(pathname + search);
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer fake-openrouter-key");
      if (pathname.endsWith("/key")) return Response.json({ data: {} });
      if (search) return Response.json({ data: [{ id: "openai/whisper-1", architecture: { output_modalities: ["transcription"] } }] });
      if (pathname.endsWith("/models")) return Response.json({ data: [{ id: "z-ai/glm-4.6:free" }] });
      expect(JSON.parse(String(init?.body)).model).toBe("z-ai/glm-4.6:free");
      return Response.json({ choices: [{ message: { content: "OK" }, finish_reason: "stop" }] });
    }));
    try {
      agents.add("openrouter", { key: "fake-openrouter-key" });
      await vi.waitFor(async () => expect((await agents.state()).models).toHaveLength(2));
      const reply = await agents.run({ role: "chat", can: "none", who: { actor: "test" }, prompt: "Reply OK" });
      expect(reply.text).toBe("OK");
      expect(agents.resolve("voice")?.model).toBe("openrouter/openai/whisper-1");
      expect(endpoints).toEqual(["/api/v1/key", "/api/v1/models", "/api/v1/models?output_modalities=transcription", "/api/v1/chat/completions"]);
    } finally { await agents.stop(); }
  });

  it("uses Gemini first for dictation and retries once on a speech-to-text account", async () => {
    const { ctx } = testApp();
    const agents = new Agents(ctx, false);
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const target = new URL(url);
      const google = target.hostname === "generativelanguage.googleapis.com";
      if (target.pathname.endsWith("/models")) return Response.json({ data: [{ id: google ? "gemini-2.5-flash" : "whisper-1" }] });
      calls.push(target.pathname);
      if (google) {
        const body = JSON.parse(String(init?.body));
        expect(body.contents[0].parts[0].text).toContain("spoken languages and native scripts");
        return new Response(null, { status: 429, headers: { "Retry-After": "120" } });
      }
      expect((init?.body as FormData).get("model")).toBe("whisper-1");
      return Response.json({ text: "Fake transcript" });
    }));
    try {
      agents.add("gemini", { key: "fake-gemini-key" });
      agents.add("openai", { key: "fake-openai-key" });
      await vi.waitFor(async () => expect((await agents.state()).models).toHaveLength(2));
      const file = await ctx.files.save({ data: Buffer.from("fixture bytes"), mime: "audio/webm", name: "fixture.webm" });
      expect(await agents.transcribe(file)).toBe("Fake transcript");
      expect(calls).toEqual(["/v1beta/models/gemini-2.5-flash:generateContent", "/v1/audio/transcriptions"]);
      await agents.setRole("voice", "off");
      await expect(agents.transcribe(file)).rejects.toThrow("Connect a model that can hear");
    } finally { await agents.stop(); }
  });

  it("keeps separate program homes and never passes app credentials", () => {
    vi.stubEnv("API_TOKEN", "dummy internal token");
    vi.stubEnv("ANTHROPIC_API_KEY", "dummy unrelated API key");
    const folder = tempDir();
    expect(cliEnv("claude", folder)).toMatchObject({ CLAUDE_CONFIG_DIR: folder });
    expect(cliEnv("codex", folder)).toMatchObject({ CODEX_HOME: folder });
    expect(cliEnv("claude", folder)).not.toHaveProperty("API_TOKEN");
    expect(cliEnv("claude", folder)).not.toHaveProperty("ANTHROPIC_API_KEY");
  });

  it("reads JSON in prose and names schema problems", () => {
    const schema = z.object({ title: z.string() });
    expect(findJson('Here it is: {"title":"quoted }"} Then notes.', schema)).toEqual({ value: { title: "quoted }" } });
    expect(findJson('Answer: true, as asked.', z.boolean())).toEqual({ value: true });
    expect(findJson('{"title":4}', schema)).toMatchObject({ problem: expect.stringContaining("title") });
    expect(retryTime("You've hit your 5-hour limit · resets 3pm (Asia/Karachi)", new Date("2026-12-05T04:00:00Z"))?.toISOString()).toBe("2026-12-05T10:00:00.000Z");
  });
});

describe("connecting other apps and phones", () => {
  it("preserves JSONC, seals a backup, and restores exactly the prior content", async () => {
    const root = tempDir();
    const config = path.join(root, "config");
    const file = path.join(config, "opencode", "opencode.jsonc");
    const source = '{\n  // The owner’s own settings\n  "theme": "system",\n}\n';
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, source);
    const data = path.join(root, "data");
    const apps = new Connections(data, new SecretStore(data), "scratch-connection-secret", root, { XDG_CONFIG_HOME: config });
    const origin = new URL("https://eye.example.test");
    expect((await apps.change("opencode", origin, true)).targets.find((target) => target.id === "opencode")).toMatchObject({ connected: true, where: file });
    const saved = readFileSync(file, "utf8");
    expect(saved).toContain("// The owner’s own settings");
    expect(saved).toContain("https://eye.example.test/mcp");
    expect(readFileSync(path.join(data, "connections/opencode.sealed"), "utf8")).not.toContain("scratch-connection-secret");
    writeFileSync(file, saved + "// new setting");
    await expect(apps.change("opencode", origin, false)).rejects.toThrow("settings file changed");
    writeFileSync(file, saved);
    await apps.change("opencode", origin, false);
    expect(readFileSync(file, "utf8")).toBe(source);
    expect(existsSync(path.join(data, "connections/opencode.sealed"))).toBe(false);
  });

  it("requires a password and accepts only valid phone addresses", async () => {
    const { request } = testApp();
    vi.stubEnv("THIRDEYE_HAS_PASSWORD", "0");
    expect(passwordIsSet()).toBe(false);
    expect((await request("POST", "/remote/start")).status).toBe(400);
    expect((await request("POST", "/remote/start", { method: "lan" })).body.error).toContain("password");
    expect((await request("GET", "/remote")).body.lan).toMatchObject({ status: "off", qr_text: "" });
    expect(tunnelAddress("Ready at https://little-blue-bird.trycloudflare.com")).toBe("https://little-blue-bird.trycloudflare.com");
    expect(tunnelAddress("https://little-blue-bird.trycloudflare.com.attacker.example")).toBe("");
    expect(lanAddress({ "Wi-Fi": [{ family: "IPv4", address: "192.168.0.6", internal: false, mac: "", netmask: "", cidr: null }] })).toBe("192.168.0.6");
  });
});

describe("chat state", () => {
  it("persists a live question and closes it when stopped", async () => {
    const { request, agents } = testApp();
    agents.answer = async (run) => {
      await (run as Turn).ask?.({ type: "permission", id: "test-question", title: "Do this?", detail: "", answer: null,
        options: [{ id: "yes", label: "Allow", kind: "allow_once" }] }, run.signal!);
      run.signal?.throwIfAborted();
      return "Finished";
    };
    const created = await request("POST", "/chat/sessions", { title: "Test" });
    const target = "/chat/sessions/" + created.body.id;
    expect((await request("POST", target + "/messages", { text: "Hello" })).status).toBe(202);
    expect((await request("GET", target)).body.session.waiting).toBe(true);
    expect((await request("POST", target + "/stop")).status).toBe(200);
    const reply = (await request("GET", target)).body;
    expect(reply.session.running).toBe(false);
    expect(reply.messages[1]).toMatchObject({ error: "Stopped.", parts: [{ type: "permission", answer: "gone" }] });
    expect((await request("POST", target + "/permission", { part_id: "test-question", option_id: "yes" })).status).toBe(409);
  });
});
