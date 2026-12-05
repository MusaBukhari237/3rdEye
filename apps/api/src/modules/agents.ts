import { MODEL_ROLES, type ConnectionKind } from "@thirdeye/contract/agents";
import { Hono } from "hono";
import { z } from "zod";
import type { AppContext, Module } from "../context.js";
import { Agents, accountRouteError } from "../agents/service.js";
import { types } from "../agents/programs.js";
import { readBody, validate } from "../http/util.js";
import { fileId } from "../schemas.js";
import { modelId as model, modelChoice } from "../agents/inputs.js";

const kind = z.enum(types.map((type) => type.kind) as [ConnectionKind, ...ConnectionKind[]]);
const label = z.string().trim().min(1).max(80).regex(/^[^\p{Cc}]+$/u).optional();
const accountFields = { label, key: z.string().trim().min(1).max(4096).optional(), base_url: z.string().trim().min(1).max(2048).optional() };
const accountCreate = z.object({ kind, ...accountFields }).strict();
const accountPatch = z.object({ ...accountFields, enabled: z.boolean().optional() }).strict();
const choice = z.object({ choice: modelChoice, effort: z.string().max(40).optional() }).strict();
const jobInput = z.object({ text: z.string().trim().min(1).max(4096).regex(/^[^\p{Cc}]+$/u) }).strict();

export function createAgentsModule(ctx: AppContext): Module {
  const agents = new Agents(ctx);
  ctx.agents = agents;
  const app = new Hono();
  app.get("/agents", async (c) => c.json(await agents.state()));
  app.post("/agents/refresh", async (c) => { agents.refresh(true); return c.json(await agents.state()); });
  app.post("/agents/connections", async (c) => {
    const { kind, ...input } = await readBody(c, accountCreate);
    try { return c.json(agents.add(kind, input)); } catch (error) { accountRouteError(error); }
  });
  app.patch("/agents/connections/:id", async (c) => {
    const input = await readBody(c, accountPatch);
    try { return c.json(agents.patch(c.req.param("id"), input)); } catch (error) { accountRouteError(error); }
  });
  app.delete("/agents/connections/:id", async (c) => {
    try { await agents.remove(c.req.param("id")); } catch (error) { accountRouteError(error); }
    return c.json({ ok: true });
  });
  app.post("/agents/connections/:id/install", (c) => c.json(agents.install(c.req.param("id"))));
  app.post("/agents/connections/:id/signin", (c) => c.json(agents.signin(c.req.param("id"))));
  app.post("/agents/connections/:id/signout", async (c) => {
    try { return c.json(await agents.signout(c.req.param("id"))); } catch (error) { accountRouteError(error); }
  });
  app.post("/agents/connections/:id/test", async (c) => c.json(await agents.test(c.req.param("id"))));
  app.put("/agents/models/star", async (c) => {
    const { id, starred } = await readBody(c, z.object({ id: model, starred: z.boolean() }).strict());
    agents.star(id, starred);
    return c.json({ ok: true });
  });
  app.put("/agents/roles/:role", async (c) => {
    const role = validate(z.enum(MODEL_ROLES), c.req.param("role"));
    const { choice: value, effort } = await readBody(c, choice);
    return c.json(await agents.setRole(role, value, effort));
  });
  app.post("/agents/transcribe", async (c) => {
    const { file_id } = await readBody(c, z.object({ file_id: fileId }).strict());
    try {
      const file = ctx.files.get(file_id);
      const text = ctx.agents === agents ? await agents.transcribe(file, c.req.raw.signal) : await ctx.agents.hear(file, undefined, c.req.raw.signal);
      return c.json({ text });
    }
    catch (error) { accountRouteError(error); }
  });
  app.get("/jobs/:id", (c) => c.json(agents.jobs.get(c.req.param("id")).job));
  app.post("/jobs/:id/input", async (c) => c.json(agents.jobs.input(c.req.param("id"), (await readBody(c, jobInput)).text)));
  app.delete("/jobs/:id", async (c) => c.json(await agents.jobs.cancel(c.req.param("id"))));
  return { routes: app, start: () => agents.start(), stop: () => agents.stop() };
}
