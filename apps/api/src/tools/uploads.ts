import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import path from "node:path";
import type { FilesService } from "../context.js";
import { MAX_UPLOAD_BYTES } from "../core/files.js";
import { badRequest } from "../errors.js";

export const uploadName = /^\.upload-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

export async function importUpload(files: FilesService, dir: string, input: { transfer: string; name: string; mime: string }, signal: AbortSignal) {
  const { transfer, name, mime } = input;
  if (!uploadName.test(transfer)) throw badRequest("The tool did not provide a valid file.");
  const source = path.join(dir, transfer);
  const prior = await lstat(source, { bigint: true }).catch(() => null);
  if (!prior?.isFile() || prior.nlink !== 1n || prior.size > MAX_UPLOAD_BYTES || await realpath(source) !== source) {
    throw badRequest("The file is missing or too large.");
  }
  const file = await open(source, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await file.stat({ bigint: true });
    if ((prior.dev !== 0n && opened.dev !== prior.dev) || opened.ino !== prior.ino || opened.nlink !== 1n || !opened.isFile() || opened.size !== prior.size) {
      throw badRequest("The file changed while it was being opened. Try again.");
    }
    signal.throwIfAborted();
    const data = file.createReadStream({ autoClose: false, signal });
    return await files.save({ name, mime, data });
  } finally { await file.close(); }
}
