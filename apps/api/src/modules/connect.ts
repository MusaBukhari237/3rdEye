import { Hono } from "hono";
import { z } from "zod";
import type { AppContext, Module } from "../context.js";
import { Connections, publicOrigin } from "../agents/connect.js";
import { RemoteAccess } from "../agents/remote.js";
import { readBody } from "../http/util.js";

export function createConnectModule(ctx: AppContext): Module {
  const apps = new Connections(ctx.config.dataDir, ctx.secrets, ctx.config.mcpToken);
  const remote = new RemoteAccess(ctx);
  const routes = new Hono();
  const method = z.object({ method: z.enum(["tunnel", "lan"]).default("tunnel") }).strict();
  routes.use("/connect", async (c, next) => { c.header("Cache-Control", "no-store"); await next(); });
  routes.use("/connect/*", async (c, next) => { c.header("Cache-Control", "no-store"); await next(); });
  routes.get("/connect", (c) => c.json(apps.info(publicOrigin(c.req.url))));
  routes.post("/connect/:target", async (c) => c.json(await apps.change(c.req.param("target"), publicOrigin(c.req.url), true)));
  routes.delete("/connect/:target", async (c) => c.json(await apps.change(c.req.param("target"), publicOrigin(c.req.url), false)));
  routes.get("/remote", (c) => c.json(remote.info(publicOrigin(c.req.url))));
  routes.post("/remote/start", async (c) => {
    const choice = c.req.header("content-type")?.includes("application/json") ? (await readBody(c, method)).method : "tunnel";
    return c.json(remote.start(publicOrigin(c.req.url), choice));
  });
  routes.post("/remote/stop", async (c) => {
    const choice = c.req.header("content-type")?.includes("application/json") ? (await readBody(c, method)).method : "tunnel";
    await remote.stop(choice);
    return c.json(remote.info(publicOrigin(c.req.url)));
  });
  return { routes, start: () => remote.restore(), stop: () => remote.close() };
}
