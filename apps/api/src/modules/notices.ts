import { Hono } from "hono";
import { z } from "zod";
import type { AppContext, Module } from "../context.js";
import { readBody, validate } from "../http/util.js";
import { Notices } from "../notices/service.js";

const report = z.object({ open: z.boolean(), client: z.string().max(128).optional() });
const cursor = z.string().refine((value) => /^[0-9A-HJKMNP-TV-Z]{26}$/.test(value) || Number.isFinite(Date.parse(value)), "Use a notice id or a date");

export function createNoticesModule(ctx: AppContext): Module {
  const notices = new Notices(ctx);
  ctx.notices = notices;
  const routes = new Hono();
  routes.post("/presence", async (c) => {
    const { open, client } = await readBody(c, report);
    notices.presence(open, client);
    return c.json({ ok: true });
  });
  routes.get("/notices", (c) => c.json(notices.list(validate(cursor.optional(), c.req.query("after") || undefined))));
  return { routes, stop: () => notices.stop() };
}
