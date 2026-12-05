/** GET /events: the live stream the web app listens to. */
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { Live } from "../live.js";

export const SSE_PING_MS = 15_000;

export function eventRoutes(live: Live, pingMs = SSE_PING_MS): Hono {
  const app = new Hono();
  app.get("/events", (c) => {
    c.header("X-Accel-Buffering", "no"); // stop reverse proxies from holding events back
    return streamSSE(c, async (stream) => {
      // Writes are chained so events stay in order.
      let writes: Promise<unknown> = Promise.resolve();
      const write = (chunk: string) => (writes = writes.then(() => stream.write(chunk)));
      const unsubscribe = live.subscribe((event) => void write(`data: ${JSON.stringify(event)}\n\n`));
      const ping = setInterval(() => void write(": ping\n\n"), pingMs);
      await write(": connected\n\n");
      try {
        await new Promise<void>((resolve) => {
          if (stream.aborted || c.req.raw.signal.aborted) return resolve();
          stream.onAbort(resolve);
        });
      } finally {
        clearInterval(ping);
        unsubscribe();
      }
    });
  });
  return app;
}
