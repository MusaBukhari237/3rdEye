/** Model choice and the one-time fallback, with a fake OpenCode. */
import type { ChatEvent } from "@thirdeye/contract";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChatService } from "../src/chat/service.js";
import { silentLogger } from "../src/log.js";
import { MAX_MODEL_RETRIES, parseModel, runPrompt } from "../src/opencode/prompt.js";
import { saveSettings } from "../src/repo/settings.js";
import { testContext } from "./helpers.js";

let ctx: ReturnType<typeof testContext>;
let events: ChatEvent[];

beforeEach(() => {
  ctx = testContext();
  events = [];
  ctx.events.subscribe((event) => events.push(event));
});

const models = () => ctx.api.prompts.map((p) => `${p.input.model.providerID}/${p.input.model.modelID}`);
async function send(agent: "hq" | "brain" | "library", text = "hello") {
  const { id } = await ctx.chat.createSession(agent);
  ctx.chat.send(id, { text });
  await ctx.chat.idle(id);
  return id;
}
const history = async (id: string) => (await ctx.chat.messages(id)).map((m) => [m.role, m.text]);

describe("parseModel", () => {
  it("splits on the first slash", () => {
    expect(parseModel("openrouter/openai/gpt-6-luna")).toEqual({ providerID: "openrouter", modelID: "openai/gpt-6-luna" });
    for (const bad of ["", "gpt", "/gpt", "openai/"]) expect(() => parseModel(bad)).toThrow("provider/model");
  });
});

describe("chat sends", () => {
  it.each([
    ["hq", "openai/gpt-6.2-sol"],
    ["brain", "openai/gpt-6.1-terra"],
    ["library", "openai/gpt-6-luna"],
  ] as const)("uses the %s agent and its model", async (agent, model) => {
    const id = await send(agent);
    expect(models()).toEqual([model]);
    expect(ctx.api.prompts[0]!.input).toMatchObject({ agent, parts: [{ type: "text", text: "hello" }] });
    // Tools are never switched off for chat: OpenCode would remember that on the session.
    expect(ctx.api.prompts[0]!.input).not.toHaveProperty("tools");
    expect(events).toEqual([{ session_id: id, type: "done" }]);
  });

  it("reads the model setting at send time", async () => {
    saveSettings(ctx.db, { "models.hq": "anthropic/claude-sonnet-5" });
    await send("hq");
    expect(models()).toEqual(["anthropic/claude-sonnet-5"]);
  });

  it("retries once with the fallback when the model returns an error", async () => {
    ctx.api.responder = (_id, input) =>
      input.model.providerID === "openai" ? { error: "quota exceeded" } : { text: "from fallback" };
    const id = await send("brain");
    expect(models()).toEqual(["openai/gpt-6.1-terra", "openrouter/openai/gpt-6-luna"]);
    expect(ctx.api.prompts[1]!.input.agent).toBe("brain");
    expect(events.map((e) => e.type)).toEqual(["tool", "done"]);
    expect(events[0]!.text).toContain("quota exceeded");
    // The failed attempt is removed, so the question appears once.
    expect(await history(id)).toEqual([
      ["user", "hello"],
      ["assistant", "from fallback"],
    ]);
  });

  it("also falls back when the request itself fails", async () => {
    ctx.api.responder = (_id, input) =>
      input.model.providerID === "openai" ? { throws: "Unexpected server error" } : { text: "ok" };
    await send("hq");
    expect(models()).toEqual(["openai/gpt-6.2-sol", "openrouter/openai/gpt-6-luna"]);
    expect(events.at(-1)!.type).toBe("done");
  });

  it("falls back when the model setting is malformed", async () => {
    saveSettings(ctx.db, { "models.hq": "broken" });
    await send("hq");
    expect(models()).toEqual(["openrouter/openai/gpt-6-luna"]);
    expect(events.map((e) => e.type)).toEqual(["tool", "done"]);
  });

  it("reports one error, and only after both models failed", async () => {
    ctx.api.responder = (_id, input) => ({ error: `${input.model.providerID} is down` });
    const id = await send("hq");
    expect(models()).toHaveLength(2);
    expect(events.map((e) => e.type)).toEqual(["tool", "error"]);
    expect(events[1]).toMatchObject({ session_id: id });
    expect(events[1]!.text).toContain("openai is down");
    expect(events[1]!.text).toContain("openrouter is down");
    expect(await history(id)).toEqual([
      ["user", "hello"],
      ["assistant", "Error: openrouter is down"],
    ]);
  });

  it("keeps the failed attempt when it already ran tools, and warns the retry", async () => {
    ctx.api.responder = (_id, input) =>
      input.model.providerID === "openai" ? { usedTool: true, error: "cut off" } : { text: "finished" };
    const id = await send("brain");
    const retry = ctx.api.prompts[1]!.input.parts;
    expect(retry).toHaveLength(2);
    expect(retry[1]).toMatchObject({ type: "text", synthetic: true });
    expect(await history(id)).toEqual([
      ["user", "hello"],
      ["assistant", "Error: cut off"],
      ["user", "hello"], // the synthetic note is hidden
      ["assistant", "finished"],
    ]);
  });

  it("does not retry after the chat was deleted", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    ctx.api.responder = async () => {
      await gate;
      return { error: "aborted" };
    };
    const { id } = await ctx.chat.createSession("hq");
    ctx.chat.send(id, { text: "hello" });
    await vi.waitFor(() => expect(ctx.api.prompts).toHaveLength(1));
    await ctx.chat.delete(id);
    release();
    await ctx.chat.idle(id);
    expect(ctx.api.prompts).toHaveLength(1);
    expect(events).toEqual([]);
  });

  it("sends messages to one session one at a time", async () => {
    let running = 0;
    let most = 0;
    ctx.api.responder = async () => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 10));
      running--;
      return { text: "ok" };
    };
    const { id } = await ctx.chat.createSession("hq");
    ctx.chat.send(id, { text: "one" });
    ctx.chat.send(id, { text: "two" });
    await ctx.chat.idle(id);
    expect(most).toBe(1);
    expect((await history(id)).filter(([role]) => role === "user")).toEqual([
      ["user", "one"],
      ["user", "two"],
    ]);
  });

  it("reconnects OpenCode to the home MCP server if that failed", async () => {
    ctx.api.mcp = { home: { status: "failed" } };
    await send("hq");
    expect(ctx.api.calls).toContain("mcpConnect home");
  });

  it("reports a chat that disappeared from OpenCode", async () => {
    const { id } = await ctx.chat.createSession("hq");
    ctx.api.sessions.delete(id);
    ctx.chat.send(id, { text: "hello" });
    await ctx.chat.idle(id);
    expect(events).toEqual([{ session_id: id, type: "error", text: "This chat no longer exists in OpenCode" }]);
  });

  it("gives up on a model that keeps retrying, and uses the fallback", async () => {
    let abortAttempt!: () => void;
    ctx.api.responder = async (sessionID, input) => {
      if (input.model.providerID !== "openai") return { text: "ok" };
      const aborted = new Promise<void>((resolve) => (abortAttempt = resolve));
      for (let attempt = 1; attempt <= MAX_MODEL_RETRIES; attempt++) {
        ctx.events.handle({
          type: "session.status",
          properties: { sessionID, status: { type: "retry", attempt, message: "rate limited" } },
        });
      }
      await aborted;
      return { error: "Aborted" };
    };
    const abort = vi.spyOn(ctx.api, "abort").mockImplementation(async () => abortAttempt());
    await send("hq");
    expect(abort).toHaveBeenCalledTimes(1);
    expect(models()).toHaveLength(2);
    expect(events[0]!.text).toContain("rate limited");
    expect(events.at(-1)!.type).toBe("done");
  });

  it("does not wait for a retry that is hours away", async () => {
    let abortAttempt!: () => void;
    ctx.api.responder = async (sessionID, input) => {
      if (input.model.providerID !== "openai") return { text: "ok" };
      const aborted = new Promise<void>((resolve) => (abortAttempt = resolve));
      const next = Date.now() + 12 * 3_600_000;
      ctx.events.handle({
        type: "session.status",
        properties: { sessionID, status: { type: "retry", attempt: 1, message: "Free usage exceeded", next } },
      });
      await aborted;
      return { error: "Aborted" };
    };
    const abort = vi.spyOn(ctx.api, "abort").mockImplementation(async () => abortAttempt());
    await send("hq");
    expect(abort).toHaveBeenCalledTimes(1);
    expect(models()).toHaveLength(2);
    expect(events[0]!.text).toContain("Free usage exceeded (available again in about 12 hours)");
    expect(events.at(-1)!.type).toBe("done");
  });

  it("uses the reason from the event stream when OpenCode only says 'server error'", async () => {
    const { id } = await ctx.api.createSession();
    ctx.api.responder = (sessionID) => {
      ctx.events.handle({
        type: "session.error",
        properties: { sessionID, error: { name: "UnknownError", data: { message: "Model not found: a/b\n  at x" } } },
      });
      return { throws: "Unexpected server error. Check server logs for details." };
    };
    await expect(
      runPrompt({ api: ctx.api, events: ctx.events, sessionID: id, agent: "hq", model: "a/b", parts: [] }),
    ).rejects.toThrow("Model not found: a/b");
  });

  it("gives up after the time limit", async () => {
    let finish!: () => void;
    ctx.api.responder = () => new Promise((resolve) => (finish = () => resolve({ error: "Aborted" })));
    vi.spyOn(ctx.api, "abort").mockImplementation(async () => finish());
    const chat = new ChatService({
      db: ctx.db,
      api: ctx.api,
      events: ctx.events,
      logger: silentLogger,
      timeoutMs: 20,
    });
    const { id } = await chat.createSession("hq");
    chat.send(id, { text: "hello" });
    await chat.idle(id);
    expect(events.at(-1)).toMatchObject({ type: "error" });
    expect(events.at(-1)!.text).toContain("No reply after");
  });
});
