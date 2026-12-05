/** Routes that only touch the database: to-dos, settings, push. */
import { Hono } from "hono";
import { z } from "zod";
import type { Config } from "../config.js";
import type { Db } from "../db/index.js";
import type { Live } from "../live.js";
import { badRequest, HttpError } from "../errors.js";
import { saveSubscription } from "../repo/push.js";
import { getSettings, getTimeZone, saveSettings } from "../repo/settings.js";
import { createTodo, deleteTodo, dueReminders, getToday, listTodos, updateTodo } from "../repo/todos.js";
import * as schemas from "../schemas.js";
import { readBody } from "./util.js";

/** `?status=` may be absent or empty, which means "no preference". */
function statusQuery<T extends z.ZodType>(schema: T, value: string | undefined): z.output<T> | undefined {
  if (!value) return undefined;
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw badRequest(`status ${JSON.stringify(value)} is not valid here`);
  return parsed.data;
}

export function dataRoutes(deps: {
  db: Db;
  config: Config;
  live: Live;
  onTodoSaved?: (todo: ReturnType<typeof createTodo>) => void;
}): Hono {
  const { db, config, live } = deps;
  const saved = (todo: ReturnType<typeof createTodo>) => {
    deps.onTodoSaved?.(todo);
    live.changed("todos");
  };
  const app = new Hono();
  const zone = () => getTimeZone(db);

  app.get("/todos", (c) => {
    const status = statusQuery(z.enum(["open", "done", "all"]), c.req.query("status"));
    return c.json(listTodos(db, { status, q: c.req.query("q"), project: c.req.query("project") }));
  });
  app.post("/todos", async (c) => {
    const todo = createTodo(db, await readBody(c, schemas.todoCreate), zone());
    saved(todo);
    return c.json(todo);
  });
  app.patch("/todos/:id", async (c) => {
    const todo = updateTodo(db, c.req.param("id"), await readBody(c, schemas.todoPatch), zone());
    saved(todo);
    return c.json(todo);
  });
  app.delete("/todos/:id", (c) => {
    deleteTodo(db, c.req.param("id"));
    live.changed("todos");
    return c.json({ ok: true });
  });

  app.get("/today", (c) => c.json(getToday(db, zone())));
  app.get("/reminders/due", (c) => c.json(dueReminders(db)));

  app.get("/settings", (c) => c.json(getSettings(db)));
  app.put("/settings", async (c) => {
    const settings = saveSettings(db, await readBody(c, schemas.settingsPatch));
    live.changed("settings");
    return c.json(settings);
  });

  app.get("/push/vapid-public-key", (c) => {
    if (!config.vapid) throw new HttpError(503, "Web Push is not configured (set the VAPID_* variables)");
    return c.json({ key: config.vapid.publicKey });
  });
  app.post("/push/subscribe", async (c) => {
    const { endpoint, keys } = await readBody(c, schemas.pushSubscribe);
    saveSubscription(db, { endpoint, ...keys });
    return c.json({ ok: true });
  });

  return app;
}
