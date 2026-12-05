import path from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import { isToolPath } from "../../../../packages/tool-sdk/manifest.mjs";
import type { AppContext, Module } from "../context.js";
import { badRequest, HttpError } from "../errors.js";
import { readBody, validate } from "../http/util.js";
import { asset, assetMissing, toolKitDir } from "../tools/assets.js";
import { methodName, toolCall, toolID } from "../tools/calls.js";
import { ToolHost } from "../tools/host.js";
import { ToolInstall } from "../tools/install.js";
import { madeSkills } from "../tools/made.js";
import { sourceInput } from "../tools/sources.js";

const rpcInput = z.object({ method: z.union([methodName, z.literal("$bridge")]), params: z.unknown().optional(), owner_action: z.boolean().optional() });
const bridgeInput = z.object({ action: methodName, args: z.array(z.unknown()).max(4).default([]) });
const installInput = z.object({ fingerprint: z.string().regex(/^[a-f0-9]{64}$/) }).passthrough();

export function createToolsModule(ctx: AppContext): Module {
  const host = new ToolHost(ctx);
  const installer = new ToolInstall(host);
  const routes = new Hono();
  const kit = toolKitDir();

  routes.get("/tools", (c) => c.json(host.list()));
  routes.get("/tools/jobs/:id", (c) => c.json(installer.job(c.req.param("id"))));
  routes.post("/tools/inspect", async (c) => {
    const input = await readBody(c, sourceInput);
    const inspection = await installer.sources.withPackage(input,
      ({ manifest, warnings, size, fingerprint }) => ({ manifest, warnings, size, fingerprint }), c.req.raw.signal);
    return c.json(inspection);
  });
  routes.post("/tools", async (c) => {
    const input = await readBody(c, installInput);
    return c.json(installer.install(validate(sourceInput, input), input.fingerprint), 202);
  });
  routes.post("/tools/make", async (c) => {
    const { brief } = await readBody(c, z.object({ brief: z.string().trim().min(1).max(12_000) }));
    if (!ctx.chat) throw new HttpError(503, "Chat is still getting ready. Try again.");
    const session = ctx.chat.create({ title: "Make a tool", origin: "tool", access: "ask" });
    setImmediate(() => {
      try { ctx.chat.send(session.id, { text: `Make me a tool for 3rdEye. ${brief}` }); }
      catch { ctx.logger.warn("Could not start the new tool chat"); }
    });
    return c.json(session, 201);
  });
  routes.get("/tools/:id", (c) => c.json(host.info(host.records.get(c.req.param("id")))));
  routes.patch("/tools/:id", async (c) => {
    const { enabled } = await readBody(c, z.object({ enabled: z.boolean().optional() }));
    const id = validate(toolID, c.req.param("id"));
    return c.json(enabled === undefined ? host.info(host.records.get(id)) : await host.setEnabled(id, enabled));
  });
  routes.delete("/tools/:id", async (c) => {
    await installer.remove(validate(toolID, c.req.param("id")), validate(z.enum(["keep", "delete"]).default("keep"), c.req.query("data")) === "delete");
    return c.json({ ok: true });
  });
  routes.post("/tools/:id/update", (c) => c.json(installer.update(validate(toolID, c.req.param("id"))), 202));
  routes.get("/tools/:id/settings", (c) => c.json(host.records.settings(host.records.get(c.req.param("id")))));
  routes.put("/tools/:id/settings", async (c) => c.json(host.setSettings(c.req.param("id"),
    await readBody(c, z.record(z.string().max(80), z.union([z.string().max(8192), z.number(), z.boolean()]))))));
  routes.post("/tools/:id/command", async (c) => {
    const { id } = await readBody(c, z.object({ id: methodName }));
    await host.command(c.req.param("id"), id, c.req.raw.signal);
    return c.json({ ok: true });
  });
  routes.get("/tools/:id/frame", (c) => {
    const row = host.records.get(c.req.param("id"));
    if (!row.enabled) throw new HttpError(409, "Switch on this tool first.");
    const manifest = host.records.manifest(row);
    const entries = [manifest.page?.entry, manifest.setup?.entry, ...manifest.widgets?.map((item) => item.entry) ?? []].filter(Boolean);
    const entry = c.req.query("entry") || manifest.page?.entry || manifest.setup?.entry;
    if (!entry || !entries.includes(entry) || !isToolPath(entry)) throw badRequest("This tool does not have that page.");
    const { token, expires_at } = host.signer.mint(row.id, host.revision(row));
    c.header("Cache-Control", "no-store");
    return c.json({ url: `/t/${token}/${row.id}/${entry}`, expires_at });
  });
  routes.post("/tools/:id/rpc", async (c) => {
    const row = host.records.get(c.req.param("id"));
    if (!row.enabled) throw new HttpError(409, "Switch on this tool first.");
    const { method, params, owner_action } = await readBody(c, rpcInput);
    const builtin = row.source === "builtin" || (row.source === "store" && !row.repo);
    const authority = { ownerAction: owner_action === true,
      mailPage: builtin && row.id === "mail" && ["read", "unread", "mail"].includes(method),
      linkPage: builtin && ["mail", "calendar", "code"].includes(row.id) && /^(?:accounts\.addWay|calendars\.addWay|github\.useWay)$/.test(method) };
    const signal = c.req.raw.signal;
    try {
      if (method === "$bridge") {
        const call = validate(bridgeInput, params);
        return c.json({ result: await toolCall(host, ctx, row, call.action, call.args, signal, false, authority) ?? null });
      }
      return c.json({ result: await host.process(row.id).call("method", { name: method, input: params }, { signal, authority }) ?? null });
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw badRequest(error instanceof Error ? error.message : "The tool could not finish. Try again.");
    }
  });

  routes.get("/store", async (c) => {
    const search = c.req.query("q")?.slice(0, 200).trim().toLocaleLowerCase();
    const category = c.req.query("category");
    const list = await installer.catalog();
    return c.json(list.filter(({ manifest }) => (!category || manifest.category === category) &&
      (!search || [manifest.name, manifest.tagline, manifest.about, manifest.author].some((item) => item.toLocaleLowerCase().includes(search)))));
  });
  routes.get("/store/:id", async (c) => {
    const item = await installer.sources.get(validate(toolID, c.req.param("id")));
    return c.json({ ...item, installed: !!host.records.find(item.id) });
  });

  routes.get("/t/kit/:file", (c) => {
    const file = c.req.param("file");
    if (kit && ["v1.css", "v1.js", "outfit-latin.woff2", "outfit-OFL.txt"].includes(file)) return asset(kit, file, true) ?? assetMissing();
    return assetMissing();
  });
  routes.get("/t/catalog/:id/*", (c) => {
    const id = c.req.param("id");
    const name = c.req.path.split("/").slice(4).join("/");
    const item = installer.sources.builtinEntries().find((item) => item.id === id);
    if (!item || (item.manifest.cover !== name && !item.manifest.screenshots?.includes(name))) return assetMissing();
    if (!/\.(png|jpe?g|webp|avif|gif)$/i.test(name)) return assetMissing();
    return asset(path.join(installer.sources.builtins, id, "dist"), name, true) ?? assetMissing();
  });
  routes.get("/t/:token/:id/*", (c) => {
    const [token, id, ...segments] = c.req.path.split("/").slice(2);
    if (!token || !id || !toolID.safeParse(id).success) return assetMissing();
    const row = host.records.find(id);
    if (!row?.enabled || !host.signer.verify(token, id, host.revision(row))) return assetMissing();
    const manifest = host.records.manifest(row);
    const name = segments.join("/");
    if (!name || name === manifest.server || !isToolPath(name)) return assetMissing();
    const direct = asset(row.path, name);
    if (direct) return direct;
    if (path.posix.extname(name) || !manifest.page || !c.req.header("accept")?.includes("text/html")) return assetMissing();
    return asset(row.path, manifest.page.entry) ?? assetMissing();
  });

  let refresh: Promise<void> | undefined;
  return {
    routes, skills: madeSkills(host, installer),
    start: () => { host.start(); refresh = installer.refreshBuiltins(); },
    stop: async () => { await refresh; await host.stop(); },
  };
}
