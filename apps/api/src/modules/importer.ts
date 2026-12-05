import type { Todo } from "@thirdeye/contract";
import { Hono } from "hono";
import { z } from "zod";
import type { AppContext, Module } from "../context.js";
import { badRequest, HttpError } from "../errors.js";
import { matchingTodo } from "../heartbeat/service.js";
import { readBody } from "../http/util.js";
import { Importer } from "../importer/service.js";
import { onDay, repeatDay } from "../repo/repeats.js";
import { getSettings, getTimeZone, saveSettings } from "../repo/settings.js";
import { listTodos } from "../repo/todos.js";
import * as schemas from "../schemas.js";
import { describeNow, localDayBounds, parseDateInput } from "../time.js";

const onboarding = z.object({
  done: z.boolean().optional(),
  step: z.enum(["welcome", "ai", "pictures", "memory", "routines", "tools", "build"]).optional(),
});
const start = z.object({
  sources: z.array(z.string().max(100)).max(100).default([]),
  text: z.string().max(200_000).optional(),
  folders: z.array(z.string().trim().min(1).max(1_000)).max(12).optional(),
  files: z.array(schemas.fileId).max(40).optional(),
});
const routine = z.object({
  title: schemas.todoCreate.shape.title,
  why: z.string().max(5_000).optional(),
  repeat: schemas.repeat.unwrap(),
  at: z.string().trim().max(64).optional(),
});
const routines = z.object({ items: z.array(routine).max(60) });

function firstTime(at: string | undefined, repeat: string, zone: string, now = new Date()) {
  if (!at) return undefined;
  const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(at);
  const start = localDayBounds(now, zone).start;
  const localDate = describeNow(start, zone).date;
  const parsed = parseDateInput(clock ? `${localDate}T${at}` : at, zone, { hour: 9, minute: 0, second: 0 });
  if (!parsed) throw badRequest("Use a time like 09:00 or a date like 2026-12-10");
  if (!clock) return parsed;
  const day = repeatDay(repeat, new Date(Date.parse(parsed) > now.getTime() ? +start - 1 : +start), zone);
  return onDay(parsed, day, zone);
}

export function createImporterModule(ctx: AppContext): Module {
  const routes = new Hono();
  const importer = new Importer(ctx);
  const { db, live } = ctx;
  routes.get("/onboarding", (c) => c.json(getSettings(db).onboarding));
  routes.patch("/onboarding", async (c) => {
    const patch = await readBody(c, onboarding);
    const settings = saveSettings(db, { onboarding: { ...getSettings(db).onboarding, ...patch } });
    live.changed("settings");
    return c.json(settings.onboarding);
  });
  routes.get("/import/sources", (c) => c.json(importer.sources().map(({ root: _root, files: _files, ...source }) => source)));
  routes.get("/import", (c) => c.json(importer.latest()));
  routes.post("/import", async (c) => c.json(importer.begin(await readBody(c, start)), 202));
  routes.post("/import/stop", (c) => c.json(importer.stop()));
  routes.post("/import/routines", async (c) => {
    const { items } = await readBody(c, routines);
    const zone = getTimeZone(db);
    const rows = items.map(({ title, repeat, at, why }) => {
      const time = firstTime(at, repeat, zone);
      return { title, repeat, due_at: time, remind_at: time, description: why, gist: why?.replace(/\s+/g, " ").trim().slice(0, 160) };
    });
    const add = ctx.skills.list().find((skill) => skill.name === "todo_add");
    if (!add) throw new HttpError(503, "To-dos are not ready. Try again shortly.");
    const saved: Todo[] = [];
    for (const row of rows) {
      const existing = matchingTodo(listTodos(db), row.title);
      if (existing) { saved.push(existing); continue; }
      const { activity_id: _activity, ...todo } = await add.run(row, { actor: "me" }) as Todo & { activity_id: string | null };
      saved.push(todo);
    }
    return c.json(saved, 201);
  });
  return { routes, start: () => importer.start(), stop: () => importer.close() };
}
