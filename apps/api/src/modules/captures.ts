import { Hono } from "hono";
import { z } from "zod";
import { CaptureStore } from "../captures/store.js";
import { CaptureWorker } from "../captures/worker.js";
import type { AppContext, Module } from "../context.js";
import { HttpError } from "../errors.js";
import { readBody, validate } from "../http/util.js";
import { fileId } from "../schemas.js";
import { defineSkill, page, receipt } from "./memory.js";

const id = z.string().min(1).max(128);
const status = z.enum(["new", "working", "done", "waiting", "failed", "dismissed"]);
const filters = z.object({ status: status.optional(), q: z.string().max(500).optional() });
const content = z.string().max(160_000);
const title = z.string().trim().max(200);
export const captureInput = z.object({
  content: content.optional(),
  files: z.array(fileId).max(40).optional(),
  from: z.enum(["app", "dock", "screenshot", "share", "agent", "phone"]).optional(),
  process: z.boolean().optional(),
});
const patch = z.object({
  content: content.optional(), title: title.optional(),
  status: z.enum(["new", "done", "dismissed"]).optional(),
});
const merge = z.object({ ids: z.array(id).min(2).max(40) });
const process = z.object({
  answer: z.string().trim().min(1).max(20_000).optional(),
  model: z.string().max(300).regex(/^[^/\s]+\/\S+$/).optional(),
});

export function createCapturesModule(ctx: AppContext): Module {
  const store = new CaptureStore(ctx);
  const worker = new CaptureWorker(ctx, store);
  const routes = new Hono();
  const changed = <T,>(value: T) => {
    ctx.live.changed("captures");
    return value;
  };
  const tracked = <T extends object,>(result: Parameters<typeof receipt<T>>[0]) => {
    if (result.activity) ctx.live.changed("activity");
    return changed(receipt(result));
  };
  ctx.captures = { add: (input) => changed(store.add(validate(captureInput, input)).value) };

  routes.get("/captures", (c) => {
    const { status, q } = validate(filters, c.req.query());
    return c.json(store.list(status, q));
  });
  routes.post("/captures", async (c) => c.json(ctx.captures.add(await readBody(c, captureInput)), 201));
  routes.patch("/captures/:id", async (c) => c.json(tracked(store.update(c.req.param("id"), await readBody(c, patch), "me"))));
  routes.delete("/captures/:id", (c) => c.json(tracked(store.remove(c.req.param("id"), "me"))));
  routes.post("/captures/merge", async (c) => c.json(tracked(store.merge((await readBody(c, merge)).ids, "me")), 201));
  routes.post("/captures/:id/process", async (c) => {
    const { answer, model } = await c.req.raw.clone().text() ? await readBody(c, process) : {};
    return c.json(changed(worker.retry(c.req.param("id"), answer, model)), 202);
  });
  routes.post("/captures/:id/chat", (c) => {
    const capture = store.get(c.req.param("id"));
    if (!ctx.chat) throw new HttpError(503, "Chat is not ready. Try again shortly.");
    const session = ctx.chat.create({ origin: "capture", title: capture.title || capture.content.slice(0, 120) || "Capture", access: "ask" });
    const text = [capture.content, capture.transcript, capture.note ? `Capture note: ${capture.note}` : ""].filter(Boolean).join("\n\n");
    ctx.chat.send(session.id, { text, files: capture.files.map((file) => file.id), context: { page: "capture" } });
    changed(store.linkChat(capture.id, session.id));
    return c.json(session, 201);
  });

  return {
    routes, start: () => worker.start(), stop: () => worker.stop(),
    skills: [
      defineSkill({ name: "capture_list", about: "List saved captures, optionally by status or words.", input: filters.shape, writes: false,
        run: ({ status, q }) => page(store.list(status, q)) }),
      defineSkill({ name: "capture_read", about: "Read one capture with its words, files and links.", input: { id }, writes: false,
        run: ({ id }) => store.get(id) }),
      defineSkill({ name: "capture_add", about: "Save words or files to captures.", input: captureInput.omit({ from: true }).shape, writes: true,
        run: (input, who) => tracked(store.add({ ...input, from: "agent" }, who.actor)) }),
      defineSkill({ name: "capture_update", about: "Edit the words, title or status of a capture.", input: { id, ...patch.shape }, writes: true,
        run: ({ id, ...input }, who) => tracked(store.update(id, input, who.actor)) }),
      defineSkill({ name: "capture_delete", about: "Delete a capture when the owner asks.", input: { id }, writes: true, risky: true,
        question: () => ({ title: "Delete this capture?" }),
        run: ({ id }, who) => tracked(store.remove(id, who.actor)) }),
      defineSkill({ name: "capture_merge", about: "Combine two or more captures into one.", input: merge.shape, writes: true,
        run: ({ ids }, who) => tracked(store.merge(ids, who.actor)) }),
      defineSkill({ name: "capture_done", about: "Finish the capture you are processing with a title and short note.",
        input: { title: title.min(1), note: z.string().trim().min(1).max(1_500) }, writes: true,
        run: (result, who) => worker.end(who, { status: "done", ...result }) }),
      defineSkill({ name: "capture_ask", about: "Ask the owner one question needed to finish this capture.",
        input: { question: z.string().trim().min(1).max(1_500) }, writes: true,
        run: ({ question }, who) => worker.end(who, { status: "waiting", note: question }) }),
    ],
  };
}
