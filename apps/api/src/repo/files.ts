import { createHash } from "node:crypto";
import type { Db } from "../db/index.js";
import { badRequest, HttpError, notFound } from "../errors.js";
import { ulid } from "ulid";

export const MAX_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_BASE64_LENGTH = Math.ceil(MAX_FILE_BYTES / 3) * 4;

const ASCII = (data: Buffer, offset: number, value: string) =>
  data.subarray(offset, offset + value.length).equals(Buffer.from(value, "ascii"));

export function imageType(data: Buffer): string | undefined {
  if (data.length >= 33 && data.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
      && data.readUInt32BE(8) === 13 && ASCII(data, 12, "IHDR")
      && data.readUInt32BE(16) > 0 && data.readUInt32BE(20) > 0) return "image/png";
  if (data.length >= 12 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff
      && data.at(-2) === 0xff && data.at(-1) === 0xd9) return "image/jpeg";
  if (data.length >= 14 && (ASCII(data, 0, "GIF87a") || ASCII(data, 0, "GIF89a"))
      && data.readUInt16LE(6) > 0 && data.readUInt16LE(8) > 0 && data.at(-1) === 0x3b) return "image/gif";
  if (data.length >= 20 && ASCII(data, 0, "RIFF") && data.readUInt32LE(4) + 8 === data.length
      && ASCII(data, 8, "WEBP") && ["VP8 ", "VP8L", "VP8X"].some((type) => ASCII(data, 12, type))) return "image/webp";
  return undefined;
}

export function saveFile(db: Db, data: Buffer, claimedMime?: string): string {
  if (data.length > MAX_FILE_BYTES) throw new HttpError(413, "Images can be up to 8 MB");
  const mime = imageType(data);
  if (!mime || (claimedMime !== undefined && claimedMime !== mime)) {
    throw badRequest("Use a valid PNG, JPEG, WebP or GIF matching its declared MIME type");
  }
  const id = ulid();
  db.prepare("INSERT INTO files (id, mime, data) VALUES (?, ?, ?)").run(id, mime, data);
  return `/files/${id}`;
}

export function getFile(db: Db, id: string): { mime: string; data: Buffer; etag: string } {
  const row = db.prepare("SELECT mime, data FROM files WHERE id = ?").get(id) as { mime: string; data: Buffer } | undefined;
  if (!row) throw notFound("Image");
  return { ...row, etag: '"' + createHash("sha256").update(row.data).digest("hex") + '"' };
}

export function decodeImage(data: string): Buffer {
  const bytes = Buffer.from(data, "base64");
  if (bytes.toString("base64") !== data) throw badRequest("Image data must be padded base64");
  return bytes;
}
