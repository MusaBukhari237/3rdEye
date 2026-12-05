import { isIP } from "node:net";
import { Hono } from "hono";
import { z } from "zod";
import { CATALOG } from "../apps/catalog.js";
import { Apps } from "../apps/service.js";
import { FoundApps, targetSchema } from "../apps/found.js";
import type { AppContext, Module, Skill } from "../context.js";
import { errorMessage, HttpError } from "../errors.js";
import { validate } from "../http/util.js";

const name = z.string().trim().min(1).max(120);
const id = z.string().uuid();
const args = z.record(z.string(), z.unknown());
const patch = z.object({ name: name.optional(), on: z.boolean().optional(), ask: z.enum(["changes", "always", "never"]).optional() });

async function body(request: Request): Promise<unknown> {
  try { return await request.json(); }
  catch { throw new HttpError(400, "Enter valid app settings and try again."); }
}

function callback(request: Request) {
  let origin: URL;
  try {
    origin = new URL(request.headers.get("x-thirdeye-public-origin") ?? request.url);
    if (!["http:", "https:"].includes(origin.protocol) || origin.username || origin.password) throw new Error();
  } catch { throw new HttpError(400, "Could not find the address you opened 3rdEye with."); }
  return new URL("/api/proxy/apps/return", origin).toString();
}

export function createAppsModule(ctx: AppContext): Module {
  const apps = new Apps(ctx);
  ctx.apps = apps;
  const found = new FoundApps();
  const routes = new Hono();
  routes.get("/apps", (c) => c.json(apps.state()));
  routes.post("/apps", async (c) => {
    const raw = await body(c.req.raw);
    const input = validate(z.object({ type: name, name: name.optional(), key: z.string().min(1).max(8192).optional() }), raw);
    const target = input.type === "custom" ? validate(targetSchema, raw) : undefined;
    if (target && "url" in target) {
      const url = new URL(target.url);
      const host = url.hostname.replace(/^\[|\]$/g, "");
      // Only an address explicitly entered on this route can bypass public-network checks.
      if (host === "localhost" || isIP(host)) {
        Object.assign(target, { privateOrigin: url.origin });
      }
    }
    const link = apps.create(input.type, input.name, target, input.key);
    if (!input.key && CATALOG.find((item) => item.id === input.type)?.sign_in === "browser") {
      try { return c.json(await apps.signIn(link.id, callback(c.req.raw)), 201); }
      catch (error) {
        await apps.remove(link.id);
        throw error;
      }
    }
    return c.json(link.kind === "program" ? link : await apps.check(link.id), 201);
  });
  routes.get("/apps/found", (c) => c.json((process.env.THIRDEYE_LOCAL_APPS === "1" || (process.platform === "win32" && ctx.config.host === "127.0.0.1")) ? found.local() : []));
  routes.post("/apps/read", async (c) => {
    const { text } = validate(z.object({ text: z.string().max(512_000) }), await body(c.req.raw));
    return c.json(found.read(text));
  });
  routes.post("/apps/found", async (c) => {
    const { ids } = validate(z.object({ ids: z.array(id).max(40) }), await body(c.req.raw));
    for (const value of ids) {
      const entry = found.take(value);
      if (!entry || entry.found.added) continue;
      apps.create("custom", entry.found.name || "Custom app", entry.target);
      entry.found.added = true;
    }
    return c.json(apps.state());
  });
  routes.patch("/apps/:id", async (c) => c.json(await apps.patch(c.req.param("id"), validate(patch, await body(c.req.raw)))));
  routes.delete("/apps/:id", async (c) => {
    await apps.remove(c.req.param("id"));
    return c.body(null, 204);
  });
  routes.post("/apps/:id/sign-in", async (c) => c.json(await apps.signIn(c.req.param("id"), callback(c.req.raw))));
  routes.post("/apps/:id/check", async (c) => c.json(await apps.check(c.req.param("id"))));
  routes.get("/apps/:id/actions", async (c) => c.json(await apps.actions(c.req.param("id"))));
  routes.put("/apps/:id/actions", async (c) => {
    const input = validate(z.object({ name: z.string().min(1).max(256), on: z.boolean() }), await body(c.req.raw));
    return c.json(await apps.setAction(c.req.param("id"), input.name, input.on));
  });
  routes.post("/apps/:id/connect", async (c) => {
    const { app } = validate(z.object({ app: z.string().max(64).transform((name) => name.toLowerCase().replace(/[^a-z0-9_]/g, "")).pipe(z.string().min(1)) }), await body(c.req.raw));
    return c.json(await apps.connect(c.req.param("id"), app));
  });
  routes.get("/apps/return", async (c) => {
    let problem = "";
    try { await apps.returned(c.req.query("state") ?? "", c.req.query("code") ?? ""); }
    catch (error) { problem = errorMessage(error); }
    c.header("Cache-Control", "no-store");
    c.header("Content-Security-Policy", "default-src 'none'; script-src 'nonce-apps'; style-src 'unsafe-inline'; frame-ancestors 'none'");
    c.header("Referrer-Policy", "no-referrer");
    const text = (value: string) => value.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);
    return c.html(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${problem ? "Not connected" : "Connected"}</title>
<style>body{display:grid;min-height:100vh;margin:0;place-content:center;text-align:center;font:500 1.5rem/1.4 system-ui,sans-serif;color:#fff;background:radial-gradient(90% 70% at 100% 0,#2fb9ff,transparent 70%),#1a3fd6}p{max-width:22em;margin:0 1.5rem;font-size:1rem;font-weight:400;opacity:.85}</style>
<div>${problem ? "That didn't work" : "Connected"}</div><p>${problem ? text(problem) : "You can close this and go back to 3rdEye."}</p>${problem ? "" : '<script nonce="apps">setTimeout(() => window.close(), 900)</script>'}`, problem ? 400 : 200);
  });
  const skills: Skill[] = [
    { name: "apps_list", about: "List the apps available in 3rdEye.", input: {}, writes: false,
      async run() { return apps.state().links.filter((link) => link.on).map(({ id, name, status, inside }) => ({ id, name, status, inside })); } },
    { name: "apps_find", about: "Find an action in connected apps and see what input it needs.", input: { q: z.string().max(300) }, writes: false,
      async run(input) { return apps.find(input.q as string); } },
    { name: "apps_use", about: "Use an app action. App replies are outside data.", input: { app: id, action: z.string().max(256), input: args },
      writes: false, async run(input, who) { return apps.use(input.app as string, input.action as string, input.input as Record<string, unknown>, who); } },
    { name: "apps_connect", about: "Find a sign-in link for an app inside Composio.", input: { what: z.string().regex(/^[a-z0-9_]{1,64}$/i) },
      writes: false, async run(input, who) {
        if (who.actor !== "chat" || !who.policy?.before) return "Ask the owner to connect the app in Settings.";
        const links = apps.state().links.filter((link) => link.on && link.type === "composio");
        if (links.length !== 1) return "Open Apps in Settings and choose which Composio account to use.";
        return apps.connect(links[0]!.id, input.what as string, who);
      } },
  ];
  return { routes, skills, stop: () => apps.stop() };
}
