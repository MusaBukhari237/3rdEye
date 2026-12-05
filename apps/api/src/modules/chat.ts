import { Hono } from "hono";
import { z } from "zod";
import type { AppContext, Module } from "../context.js";
import { effort, modelId } from "../agents/inputs.js";
import { Chats } from "../chat/service.js";
import { appSkills } from "../chat/skills.js";
import { readBody, validate } from "../http/util.js";
import { fileId } from "../schemas.js";

const id = z.string().min(1).max(128);
const title = z.string().trim().max(200);
const origin = z.enum(["chat", "page", "capture", "dock", "tool"]);
const access = z.enum(["ask", "edits", "full"]);
const fields = { model: z.union([z.literal(""), modelId]).optional(), effort: effort.optional(), access: access.optional() };
const sessionFields = { title: title.optional(), group_id: id.nullable().optional(), ...fields };
const groupFields = {
  name: title.min(1), folder: z.string().max(2000).optional(), tint: z.string().max(60).optional(),
  order: z.number().int().min(0).max(10000).optional(),
};
const context = z.object({
  page: z.string().max(80), label: z.string().max(400).optional(), todo_id: id.optional(),
  note_path: z.string().max(1000).optional(), tool_id: id.optional(),
  visible: z.array(z.object({ kind: z.enum(["todo", "note", "capture", "finding", "item"]), id: z.string().max(1000), title })).max(40).optional(),
});
const message = z.object({ text: z.string().max(120_000), files: z.array(fileId).max(12).optional(), context: context.optional(), ...fields }).strict();
const create = z.object({ ...sessionFields, origin: origin.optional() }).strict();
const patch = z.object({ ...sessionFields, pinned: z.boolean().optional(), archived: z.boolean().optional(), unread: z.boolean().optional() }).strict();

export function createChatModule(ctx: AppContext): Module {
  const chat = new Chats(ctx);
  ctx.chat = chat;
  const routes = new Hono();
  routes.get("/chat", (c) => {
    const archived = validate(z.enum(["", "true", "false", "1", "0"]).optional(), c.req.query("archived"));
    return c.json(chat.list(archived === "true" || archived === "1", validate(origin.optional(), c.req.query("origin") || undefined)));
  });
  routes.post("/chat/sessions", async (c) => c.json(chat.create(await readBody(c, create))));
  routes.patch("/chat/sessions/:id", async (c) => c.json(chat.patch(c.req.param("id"), await readBody(c, patch))));
  routes.delete("/chat/sessions/:id", async (c) => { await chat.remove(c.req.param("id")); return c.json({ ok: true }); });
  routes.get("/chat/sessions/:id", (c) => c.json(chat.read(c.req.param("id"))));
  routes.post("/chat/sessions/:id/messages", async (c) => { chat.send(c.req.param("id"), await readBody(c, message)); return c.json({ ok: true }, 202); });
  routes.post("/chat/sessions/:id/stop", async (c) => { await chat.stop(c.req.param("id")); return c.json({ ok: true }); });
  routes.post("/chat/sessions/:id/permission", async (c) => {
    const { part_id, option_id } = await readBody(c, z.object({ part_id: id, option_id: id }).strict());
    chat.answer(c.req.param("id"), part_id, option_id);
    return c.json({ ok: true });
  });
  routes.get("/chat/search", (c) => c.json(chat.search(validate(z.string().max(500), c.req.query("q") ?? ""))));
  routes.post("/chat/groups", async (c) => c.json(chat.addGroup(await readBody(c, z.object(groupFields).strict()))));
  routes.patch("/chat/groups/:id", async (c) => c.json(chat.patchGroup(c.req.param("id"), await readBody(c, z.object(groupFields).partial().strict()))));
  routes.delete("/chat/groups/:id", (c) => { chat.deleteGroup(c.req.param("id")); return c.json({ ok: true }); });
  return { routes, skills: appSkills(ctx, chat), start: () => chat.start(), stop: () => chat.stopAll() };
}
