/** The event stream over a real socket: clients that go away must be forgotten. */
import { serve, type ServerType } from "@hono/node-server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { API_TOKEN, testContext } from "./helpers.js";

const ctx = testContext();
let server: ServerType;
let base: string;
const listeners = () => (ctx.events as unknown as { listeners: Set<unknown> }).listeners.size;

beforeAll(async () => {
  const port = await new Promise<number>((resolve) => {
    server = serve({ fetch: ctx.app.fetch, port: 0, hostname: "127.0.0.1" }, (info) => resolve(info.port));
  });
  base = `http://127.0.0.1:${port}`;
});
afterAll(() => {
  server.close();
});

describe("GET /chat/events", () => {
  it("delivers events to every client and drops the ones that disconnect", async () => {
    const connect = async () => {
      const abort = new AbortController();
      const res = await fetch(`${base}/chat/events`, {
        headers: { authorization: `Bearer ${API_TOKEN}` },
        signal: abort.signal,
      });
      const reader = res.body!.getReader();
      let text = "";
      const until = async (marker: string) => {
        while (!text.includes(marker)) {
          const { value, done } = await reader.read();
          if (done) throw new Error("ended");
          text += new TextDecoder().decode(value);
        }
        return text;
      };
      await until(": connected");
      return { abort, until };
    };

    const first = await connect();
    const second = await connect();
    expect(listeners()).toBe(2);
    ctx.events.emit({ session_id: "s", type: "done" });
    await first.until('data: {"session_id":"s","type":"done"}');
    await second.until('data: {"session_id":"s","type":"done"}');

    first.abort.abort();
    await vi.waitFor(() => expect(listeners()).toBe(1));
    second.abort.abort();
    await vi.waitFor(() => expect(listeners()).toBe(0));
  });
});
