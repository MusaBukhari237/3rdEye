/** Anything the owner, an agent or a tool adds: pictures, recordings, documents. Bytes are on disk, facts in the database. */
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { FileRef } from "@thirdeye/contract/chat";
import { Hono } from "hono";
import { ulid } from "ulid";
import { z } from "zod";
import type { FilesService } from "../context.js";
import type { Db } from "../db/index.js";
import { badRequest, HttpError, notFound } from "../errors.js";
import { decodeImage, imageType } from "../repo/files.js";
import * as schemas from "../schemas.js";
import { validate } from "../http/util.js";

export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

/** Shown in the page; everything else is a download, so a stored HTML or SVG file can never run here. */
const INLINE = /^(?:image\/(?:png|jpeg|webp|gif|avif)|audio\/[\w.+-]+|video\/[\w.+-]+|application\/pdf)$/;

const legacyUpload = z.object({ mime: z.string(), data: z.string().min(1) });

type Row = { id: string; mime: string; name: string; size: number; data: Buffer | null };

export class Files implements FilesService {
  private readonly dir: string;

  constructor(private readonly db: Db, dataDir: string) {
    this.dir = path.join(dataDir, "files");
    mkdirSync(this.dir, { recursive: true });
  }

  async save({ data, mime, name }: { data: Buffer | NodeJS.ReadableStream; mime: string; name: string }): Promise<FileRef> {
    const id = ulid();
    const target = path.join(this.dir, id);
    const partial = `${target}.part`;
    try {
      if (Buffer.isBuffer(data)) {
        if (data.length > MAX_UPLOAD_BYTES) throw tooBig();
        writeFileSync(partial, data);
      } else {
        let size = 0;
        await pipeline(data, async function* (chunks: AsyncIterable<unknown>) {
          for await (const chunk of chunks as AsyncIterable<Buffer>) {
            if ((size += chunk.length) > MAX_UPLOAD_BYTES) throw tooBig();
            yield chunk;
          }
        }, createWriteStream(partial));
      }
      const size = statSync(partial).size;
      if (!size) throw badRequest("The file is empty");
      const type = mime.split(";")[0]!.trim().toLowerCase();
      const row = {
        id, size, mime: /^[\w.+-]+\/[\w.+-]+$/.test(type) ? type : "application/octet-stream",
        name: path.basename(name.replaceAll("\\", "/")).replace(/[\p{Cc}]/gu, "").slice(0, 200) || "file",
      };
      renameSync(partial, target);
      this.db.prepare("INSERT INTO files (id, mime, name, size, created_at) VALUES (@id, @mime, @name, @size, @at)")
        .run({ ...row, at: new Date().toISOString() });
      return asRef(row);
    } catch (error) {
      rmSync(partial, { force: true });
      throw error;
    }
  }

  private row(id: string): Row {
    const row = this.db.prepare("SELECT id, mime, name, size, data FROM files WHERE id = ?").get(id) as Row | undefined;
    if (!row) throw notFound("File");
    return row;
  }

  get(id: string): FileRef {
    return asRef(this.row(id));
  }

  path(id: string): string {
    const row = this.row(id);
    const target = path.join(this.dir, row.id);
    // Pictures from version 2 move to disk the first time a program needs them.
    if (!existsSync(target) && row.data) writeFileSync(target, row.data);
    if (!existsSync(target)) throw notFound("File");
    return target;
  }

  read(id: string): Buffer {
    return readFileSync(this.path(id));
  }

  remove(id: string): void {
    this.db.prepare("DELETE FROM files WHERE id = ?").run(id);
    if (schemas.fileId.safeParse(id).success) rmSync(path.join(this.dir, id), { force: true });
  }

  routes(): Hono {
    const app = new Hono();
    app.post("/files", async (c) => {
      const type = c.req.header("content-type") ?? "";
      if (type.startsWith("application/json")) {
        const { mime, data } = validate(legacyUpload, await c.req.json().catch(() => null));
        const bytes = decodeImage(data);
        if (imageType(bytes) !== mime) throw badRequest("Use a valid PNG, JPEG, WebP or GIF matching its declared MIME type");
        return c.json(await this.save({ data: bytes, mime, name: "picture" }), 201);
      }
      const file = (await c.req.formData().catch(() => { throw badRequest("Send the file as multipart/form-data"); })).get("file");
      if (!(file instanceof File)) throw badRequest("The field file is missing");
      const data = Readable.fromWeb(file.stream() as Parameters<typeof Readable.fromWeb>[0]);
      return c.json(await this.save({ data, mime: file.type, name: file.name }), 201);
    });
    app.get("/files/:id", (c) => {
      const id = validate(schemas.fileId, c.req.param("id"));
      const ref = this.get(id);
      const filename = this.path(id);
      const headers: Record<string, string> = {
        "Content-Type": INLINE.test(ref.mime) ? ref.mime : "application/octet-stream",
        "Content-Disposition": `${INLINE.test(ref.mime) ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(ref.name)}`,
        "X-Content-Type-Options": "nosniff", "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=31536000, immutable", ETag: `"${id}"`,
      };
      if (c.req.header("if-none-match") === headers.ETag) return new Response(null, { status: 304, headers });
      const size = statSync(filename).size;
      const range = /^bytes=(\d*)-(\d*)$/.exec(c.req.header("range") ?? "");
      let start = 0;
      let end = size - 1;
      if (range && (range[1] || range[2])) {
        start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
        if (range[1] && range[2]) end = Math.min(end, Number(range[2]));
        if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
        headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
      }
      headers["Content-Length"] = String(end - start + 1);
      const body = Readable.toWeb(createReadStream(filename, { start, end })) as ReadableStream;
      return new Response(body, { status: headers["Content-Range"] ? 206 : 200, headers });
    });
    return app;
  }
}

const asRef = ({ id, mime, name, size }: Omit<Row, "data">): FileRef => ({ id, url: `/files/${id}`, name, mime, size });
const tooBig = () => new HttpError(413, `Files can be up to ${MAX_UPLOAD_BYTES / 1024 / 1024} MB`);
