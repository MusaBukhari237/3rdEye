/** Memory and activity routes. */
import { Hono } from "hono";
import { z } from "zod";
import type { AppContext } from "../context.js";
import type { NoteChanges } from "../memory/vault.js";
import { listActivity, recordActivity, undoActivity } from "../repo/activity.js";
import * as schemas from "../schemas.js";
import { readBody, validate } from "./util.js";
import { folderOf, nameOf } from "../modules/memory.js";

export function memoryRoutes({ db, vault, live }: Pick<AppContext, "db" | "vault" | "live">): Hono {
  const app = new Hono();
  const changed = <T,>(value: T): T => {
    live.changed("memory");
    return value;
  };
  const effect = <T extends object>(value: T, ref: string, action: "add" | "delete" | "move", title: string, changes: NoteChanges) => {
    const hasChanges = Object.keys(changes.before).length || Object.keys(changes.after).length || Object.keys(changes.folders?.after ?? {}).length;
    const activity = hasChanges ? recordActivity(db, { actor: "me", kind: "memory", action, title, ref }, changes) : undefined;
    if (activity) live.changed("activity");
    return changed({ ...value, activity_id: activity?.id ?? null });
  };
  app.get("/memory/tree", (c) => c.json(vault.tree()));
  app.get("/memory/note", (c) => c.json(vault.read(validate(schemas.notePath, c.req.query("path")))));
  app.put("/memory/note", async (c) => {
    const input = await readBody(c, schemas.memoryWrite);
    return c.json(changed(vault.write(input.path, input.content, input.base_hash).note));
  });
  app.delete("/memory/note", (c) => {
    const path = validate(schemas.notePath, c.req.query("path"));
    return c.json(effect({ ok: true }, path, "delete", `Deleted “${nameOf(path)}”`, vault.trash(path)));
  });
  app.post("/memory/folder", async (c) => {
    const { path } = await readBody(c, z.object({ path: schemas.notePath }));
    const { changes, ...value } = vault.createFolder(path);
    return c.json(effect(value, path, "add", `Made “${nameOf(path)}”`, changes), 201);
  });
  app.delete("/memory/folder", (c) => {
    const path = validate(schemas.notePath, c.req.query("path"));
    return c.json(effect({ ok: true }, path, "delete", `Deleted the folder “${nameOf(path)}”`, vault.deleteFolder(path)));
  });
  app.post("/memory/move", async (c) => {
    const { from, to } = await readBody(c, schemas.memoryMove);
    const { changes, ...value } = vault.relocate(from, to);
    return c.json(effect(value, to, "move", nameOf(from) === nameOf(to) ? `Moved “${nameOf(from)}” to ${folderOf(to)}` : `Renamed “${nameOf(from)}” to “${nameOf(to)}”`, changes));
  });
  app.post("/memory/copy", async (c) => {
    const { from, to } = await readBody(c, schemas.memoryMove);
    const { changes, ...value } = vault.relocate(from, to, true);
    return c.json(effect(value, to, "add", `Copied “${nameOf(from)}”`, changes), 201);
  });
  app.get("/memory/search", (c) => c.json(vault.search(validate(schemas.memoryQuery, c.req.query("q") ?? ""))));
  app.get("/memory/graph", (c) => c.json(vault.graph()));
  app.get("/memory/history", (c) => c.json(vault.historyFor(validate(schemas.notePath, c.req.query("path")))));
  app.post("/memory/restore", async (c) => {
    const { path, id } = await readBody(c, schemas.memoryRestore);
    return c.json(changed(vault.restore(path, id)));
  });

  app.get("/activity", (c) => c.json(listActivity(db, validate(schemas.activityLimit, c.req.query("limit")))));
  app.post("/activity/:id/undo", (c) => {
    const entry = undoActivity(db, vault, validate(schemas.fileId, c.req.param("id")));
    live.changed(entry.kind === "memory" ? "memory" : entry.kind === "capture" ? "captures" :
      entry.kind === "finding" ? "heartbeat" : "todos");
    live.changed("activity");
    return c.json(entry);
  });
  return app;
}
