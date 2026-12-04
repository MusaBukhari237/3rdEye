import { Hono } from "hono";
import type { Db } from "../db/index.js";
import type { HeartbeatWorker } from "../heartbeat/worker.js";
import type { MemoryVault } from "../memory/vault.js";
import { listActivity, undoActivity } from "../repo/activity.js";
import { decodeImage, getFile, MAX_BASE64_LENGTH, saveFile } from "../repo/files.js";
import { updateFinding } from "../repo/heartbeat.js";
import { storeSignals } from "../repo/signals.js";
import * as schemas from "../schemas.js";
import { z } from "zod";
import { readBody, validate } from "./util.js";

const upload = z.object({
  mime: z.enum(["image/png", "image/jpeg", "image/webp", "image/gif"]),
  data: z.string().min(1).max(MAX_BASE64_LENGTH),
});

export function v2Routes({ db, vault, heartbeat }: { db: Db; vault: MemoryVault; heartbeat: HeartbeatWorker }): Hono {
  const app = new Hono();
  app.get("/memory/tree", (c) => c.json(vault.tree()));
  app.get("/memory/note", (c) => c.json(vault.read(validate(schemas.notePath, c.req.query("path")))));
  app.put("/memory/note", async (c) => {
    const input = await readBody(c, schemas.memoryWrite);
    return c.json(vault.write(input.path, input.content, input.base_hash).note);
  });
  app.delete("/memory/note", (c) => {
    vault.trash(validate(schemas.notePath, c.req.query("path")));
    return c.json({ ok: true });
  });
  app.post("/memory/move", async (c) => {
    const { from, to } = await readBody(c, schemas.memoryMove);
    return c.json(vault.move(from, to));
  });
  app.get("/memory/search", (c) => c.json(vault.search(validate(schemas.memoryQuery, c.req.query("q") ?? ""))));
  app.get("/memory/graph", (c) => c.json(vault.graph()));
  app.get("/memory/history", (c) => c.json(vault.historyFor(validate(schemas.notePath, c.req.query("path")))));
  app.post("/memory/restore", async (c) => {
    const { path, id } = await readBody(c, schemas.memoryRestore);
    return c.json(vault.restore(path, id));
  });

  app.get("/activity", (c) => c.json(listActivity(db, validate(schemas.activityLimit, c.req.query("limit")))));
  app.post("/activity/:id/undo", (c) => c.json(undoActivity(db, vault, validate(schemas.fileId, c.req.param("id")))));

  app.get("/heartbeat", (c) => c.json(heartbeat.status()));
  app.post("/heartbeat/run", (c) => c.json(heartbeat.run(), 202));
  app.patch("/heartbeat/findings/:id", async (c) => {
    const { state } = await readBody(c, schemas.findingPatch);
    return c.json(updateFinding(db, validate(schemas.fileId, c.req.param("id")), state));
  });
  app.post("/signals", async (c) => {
    const { source, items } = await readBody(c, schemas.signals);
    return c.json({ ok: true, stored: storeSignals(db, source, items) });
  });

  app.post("/files", async (c) => {
    const { mime, data } = await readBody(c, upload);
    return c.json({ url: saveFile(db, decodeImage(data), mime) }, 201);
  });
  app.get("/files/:id", (c) => {
    const { mime, data, etag } = getFile(db, validate(schemas.fileId, c.req.param("id")));
    const headers = {
      "Content-Type": mime, "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=31536000, immutable", ETag: etag,
    };
    if (c.req.header("if-none-match") === etag) return new Response(null, { status: 304, headers });
    return new Response(new Uint8Array(data), { headers });
  });
  return app;
}
