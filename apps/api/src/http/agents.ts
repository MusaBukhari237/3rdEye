/** Routes that wrap the OpenCode server: accounts/models and chat. */
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { ChatService } from "../chat/service.js";
import type { EventHub } from "../opencode/events.js";
import type { ProviderService } from "../opencode/providers.js";
import * as schemas from "../schemas.js";
import { readBody, validate } from "./util.js";

export const SSE_HEARTBEAT_MS = 15_000;

export function providerRoutes(providers: ProviderService): Hono {
  const app = new Hono();
  const id = (raw: string) => validate(schemas.providerId, raw);

  app.get("/providers", async (c) => c.json(await providers.list()));
  app.post("/providers/:id/oauth/start", async (c) => {
    const { method } = await readBody(c, schemas.oauthStart);
    return c.json(await providers.startOAuth(id(c.req.param("id")), method));
  });
  app.post("/providers/:id/oauth/finish", async (c) => {
    const { method, code } = await readBody(c, schemas.oauthFinish);
    await providers.finishOAuth(id(c.req.param("id")), method, code);
    return c.json({ ok: true });
  });
  app.put("/providers/:id/key", async (c) => {
    const input = await readBody(c, schemas.apiKey);
    await providers.setKey(id(c.req.param("id")), input);
    return c.json({ ok: true });
  });
  app.delete("/providers/:id/auth", async (c) => {
    await providers.removeAuth(id(c.req.param("id")));
    return c.json({ ok: true });
  });

  return app;
}

export function chatRoutes(deps: { chat: ChatService; events: EventHub; heartbeatMs?: number }): Hono {
  const { chat, events } = deps;
  const app = new Hono();

  app.get("/chat/events", (c) => {
    c.header("X-Accel-Buffering", "no"); // stop reverse proxies from holding events back
    return streamSSE(c, async (stream) => {
      // Writes are chained so events stay in order.
      let writes: Promise<unknown> = Promise.resolve();
      const write = (chunk: string) => (writes = writes.then(() => stream.write(chunk)));
      const unsubscribe = events.subscribe((event) => void write(`data: ${JSON.stringify(event)}\n\n`));
      const heartbeat = setInterval(() => void write(": ping\n\n"), deps.heartbeatMs ?? SSE_HEARTBEAT_MS);
      await write(": connected\n\n");
      try {
        await new Promise<void>((resolve) => {
          if (stream.aborted || c.req.raw.signal.aborted) return resolve();
          stream.onAbort(resolve);
        });
      } finally {
        clearInterval(heartbeat);
        unsubscribe();
      }
    });
  });

  app.get("/chat/sessions", async (c) => c.json(await chat.listSessions()));
  app.post("/chat/sessions", async (c) => {
    const { agent, title } = await readBody(c, schemas.chatCreate);
    return c.json(await chat.createSession(agent, title || undefined));
  });
  app.get("/chat/sessions/:id/messages", async (c) => c.json(await chat.messages(c.req.param("id"))));
  app.post("/chat/sessions/:id/messages", async (c) => {
    chat.send(c.req.param("id"), await readBody(c, schemas.chatSend));
    return c.json({ ok: true }, 202);
  });
  app.delete("/chat/sessions/:id", async (c) => {
    await chat.delete(c.req.param("id"));
    return c.json({ ok: true });
  });

  return app;
}
