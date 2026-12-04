/** Routes that only touch the database: to-dos, captures, library queue, settings, push. */
import { Hono } from "hono";
import { z } from "zod";
import type { Config } from "../config.js";
import type { Db } from "../db/index.js";
import { badRequest, HttpError } from "../errors.js";
import { detectPlatform } from "../library/platform.js";
import { createCapture, listCaptures, updateCapture } from "../repo/captures.js";
import { libraryTree, listLibrary, queueUrl, retryLibraryItem } from "../repo/library.js";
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
  onLibraryQueued: () => void;
  onCaptureCreated?: () => void;
  onTodoSaved?: (todo: ReturnType<typeof createTodo>) => void;
}): Hono {
  const { db, config } = deps;
  const app = new Hono();
  const zone = () => getTimeZone(db);

  app.get("/todos", (c) => {
    const status = statusQuery(z.enum(["open", "done", "all"]), c.req.query("status"));
    return c.json(listTodos(db, { status, q: c.req.query("q"), project: c.req.query("project") }));
  });
  app.post("/todos", async (c) => {
    const todo = createTodo(db, await readBody(c, schemas.todoCreate), zone());
    deps.onTodoSaved?.(todo);
    return c.json(todo);
  });
  app.patch("/todos/:id", async (c) => {
    const todo = updateTodo(db, c.req.param("id"), await readBody(c, schemas.todoPatch), zone());
    deps.onTodoSaved?.(todo);
    return c.json(todo);
  });
  app.delete("/todos/:id", (c) => {
    deleteTodo(db, c.req.param("id"));
    return c.json({ ok: true });
  });

  app.get("/today", (c) => c.json(getToday(db, zone())));
  app.get("/reminders/due", (c) => c.json(dueReminders(db)));

  app.get("/captures", (c) =>
    c.json(listCaptures(db, statusQuery(z.enum([...schemas.captureStatus.options, "all"]), c.req.query("status")))),
  );
  app.post("/captures", async (c) => {
    const capture = createCapture(db, await readBody(c, schemas.captureCreate));
    deps.onCaptureCreated?.();
    return c.json(capture);
  });
  app.patch("/captures/:id", async (c) =>
    c.json(updateCapture(db, c.req.param("id"), await readBody(c, schemas.capturePatch))),
  );

  app.get("/library", (c) => {
    const status = statusQuery(z.enum([...schemas.libraryStatus.options, "all"]), c.req.query("status"));
    return c.json(listLibrary(db, { status, q: c.req.query("q") }));
  });
  app.get("/library/tree", (c) => c.json(libraryTree(db)));
  app.post("/library", async (c) => {
    const { urls } = await readBody(c, schemas.libraryAdd);
    const items = db.transaction(() =>
      [...new Set(urls.map((url) => new URL(url).href))].map((url) => queueUrl(db, url, detectPlatform(url))),
    )();
    deps.onLibraryQueued();
    return c.json(items);
  });
  app.post("/library/:id/retry", (c) => {
    const item = retryLibraryItem(db, c.req.param("id"));
    deps.onLibraryQueued();
    return c.json(item);
  });

  app.get("/settings", (c) => c.json(getSettings(db)));
  app.put("/settings", async (c) => c.json(saveSettings(db, await readBody(c, schemas.settingsPatch))));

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
