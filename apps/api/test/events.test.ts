/** Translation of OpenCode events. The shapes below are copied from a real opencode 1.19.6 server. */
import type { ChatEvent } from "@thirdeye/contract";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { silentLogger } from "../src/log.js";
import type { OpencodeEvent } from "../src/opencode/api.js";
import { EventHub } from "../src/opencode/events.js";
import { FakeOpencode } from "./helpers.js";

let api: FakeOpencode;
let hub: EventHub;
let out: ChatEvent[];

beforeEach(() => {
  api = new FakeOpencode();
  hub = new EventHub(api, { isChatSession: (id) => id === "ses_chat", logger: silentLogger });
  out = [];
  hub.subscribe((event) => out.push(event));
});

const sessionID = "ses_chat";
const message = (id: string, role: string): OpencodeEvent => ({
  type: "message.updated",
  properties: { sessionID, info: { id, sessionID, role } },
});
const part = (id: string, messageID: string, type: string, extra: object = {}, session = sessionID): OpencodeEvent => ({
  type: "message.part.updated",
  properties: { sessionID: session, part: { id, messageID, sessionID: session, type, ...extra }, time: 1 },
});
const delta = (partID: string, messageID: string, text: string, session = sessionID): OpencodeEvent => ({
  type: "message.part.delta",
  properties: { sessionID: session, messageID, partID, field: "text", delta: text },
});
const status = (type: string, session = sessionID): OpencodeEvent => ({
  type: "session.status",
  properties: { sessionID: session, status: { type } },
});
const idle = (session = sessionID): OpencodeEvent => ({ type: "session.idle", properties: { sessionID: session } });
const failure = (text: string, session = sessionID): OpencodeEvent => ({
  type: "session.error",
  properties: { sessionID: session, error: { name: "APIError", data: { message: text, isRetryable: false } } },
});
const feed = (...events: OpencodeEvent[]) => events.forEach((e) => hub.handle(e));

describe("event translation", () => {
  it("forwards answer text but never reasoning or the user's own text", () => {
    feed(
      message("u", "user"),
      part("pu", "u", "text", { text: "hi" }),
      delta("pu", "u", "hi"),
      message("a", "assistant"),
      part("pr", "a", "reasoning", { text: "" }),
      delta("pr", "a", "SECRET THOUGHT"),
      part("pt", "a", "text", { text: "" }),
      delta("pt", "a", "Hel"),
      delta("pt", "a", "lo"),
      delta("unknown-part", "a", "maybe reasoning"),
      idle(),
    );
    expect(out).toEqual([
      { session_id: sessionID, type: "delta", text: "Hel" },
      { session_id: sessionID, type: "delta", text: "lo" },
      { session_id: sessionID, type: "done" },
    ]);
  });

  it("announces each tool call once, by name", () => {
    const tool = (state: string) =>
      part("p1", "a", "tool", { tool: "home_todo_add", callID: "c1", state: { status: state } });
    feed(tool("pending"), tool("running"), tool("running"), tool("completed"));
    expect(out).toEqual([{ session_id: sessionID, type: "tool", text: "home_todo_add" }]);
  });

  it("ignores sessions that are not chats", () => {
    feed(part("p", "a", "text", {}, "ses_pipeline"), delta("p", "a", "x", "ses_pipeline"), idle("ses_pipeline"));
    feed(failure("boom", "ses_pipeline"));
    expect(out).toEqual([]);
  });

  it("forwards done and error for replies it did not start", () => {
    feed(failure("it broke\n    at stack"), idle());
    expect(out).toEqual([
      { session_id: sessionID, type: "error", text: "it broke" },
      { session_id: sessionID, type: "done" },
    ]);
  });

  it("holds back done and error for sessions it sends to, including OpenCode's repeated idle", async () => {
    const turn = hub.beginTurn(sessionID);
    feed(status("busy"), failure("bad key"), status("idle"), idle());
    await turn.waitIdle(10);
    turn.end();
    feed(message("a", "assistant"), status("idle"), idle(), failure("late"));
    expect(out).toEqual([]);
    expect(turn.errors).toEqual(["bad key"]);
  });

  it("rejects permission prompts and questions so a session cannot hang", () => {
    const rejectPermission = vi.spyOn(api, "rejectPermission");
    const rejectQuestion = vi.spyOn(api, "rejectQuestion");
    feed(
      { type: "permission.asked", properties: { id: "per_1", sessionID, permission: "external_directory" } },
      { type: "question.asked", properties: { id: "que_1", sessionID: "ses_pipeline" } },
    );
    expect(rejectPermission).toHaveBeenCalledWith("per_1");
    expect(rejectQuestion).toHaveBeenCalledWith("que_1");
    expect(out).toEqual([{ session_id: sessionID, type: "tool", text: "permission denied: external_directory" }]);
  });

  it("keeps serving other listeners when one throws", () => {
    hub.subscribe(() => {
      throw new Error("client went away");
    });
    const late: ChatEvent[] = [];
    hub.subscribe((e) => late.push(e));
    hub.emit({ session_id: "x", type: "done" });
    expect(late).toHaveLength(1);
  });
});

describe("upstream subscription", () => {
  it("keeps one subscription for all listeners and reconnects when it ends", async () => {
    let subscriptions = 0;
    let turnDone!: Promise<void>;
    api.subscribe = async (signal) => {
      const run = ++subscriptions;
      return (async function* () {
        yield { type: "server.connected", properties: {} };
        if (run === 1) return; // OpenCode closes the stream when it reloads
        if (run === 2) throw new Error("connection reset");
        const turn = hub.beginTurn(sessionID);
        turnDone = turn.waitIdle(5_000);
        yield status("busy");
        yield message("a", "assistant");
        yield part("p", "a", "text", { text: "" });
        yield delta("p", "a", "back");
        yield idle();
        await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
      })();
    };
    const second: ChatEvent[] = [];
    hub.subscribe((e) => second.push(e));
    hub.start();
    hub.start();
    await vi.waitFor(() => expect(out).toHaveLength(1), { timeout: 10_000 });
    await turnDone;
    expect(subscriptions).toBe(3);
    expect(second).toEqual(out);
    hub.stop();
  });
});
