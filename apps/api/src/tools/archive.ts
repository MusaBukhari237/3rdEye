import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { isToolPath } from "../../../../packages/tool-sdk/manifest.mjs";

export const ARCHIVE_BYTES = 16 * 1024 * 1024;
export const UNPACKED_BYTES = 64 * 1024 * 1024;
export const MAX_FILES = 1800;
export const MAX_FILE_BYTES = 16 * 1024 * 1024;
const BLOCK = 512;

const string = (bytes: Buffer) => new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, bytes.indexOf(0) === -1 ? bytes.length : bytes.indexOf(0)));
const fail = (message: string): never => { throw new Error(message); };

function octal(bytes: Buffer) {
  const value = string(bytes).trim();
  if (!/^[0-7]+$/.test(value)) fail("The download contains an unreadable file header.");
  return Number.parseInt(value, 8);
}

function pax(bytes: Buffer) {
  if (bytes.length > 8192) fail("The download contains too much file information.");
  const metadata = new Map<string, string>();
  let offset = 0;
  while (offset < bytes.length) {
    const sep = bytes.indexOf(32, offset);
    if (sep < 0 || sep - offset > 6) fail("The download contains unreadable file information.");
    const length = Number(string(bytes.subarray(offset, sep)));
    const next = offset + length;
    if (!Number.isInteger(length) || next <= sep + 2 || next > bytes.length || bytes[next - 1] !== 10) {
      fail("The download contains unreadable file information.");
    }
    const entry = string(bytes.subarray(sep + 1, next - 1));
    const equals = entry.indexOf("=");
    const key = entry.slice(0, equals);
    if (equals < 1 || /^(?:GNU\.sparse|SCHILY\.realsize|linkpath|size)/.test(key)) fail("This download uses an unsupported file type.");
    metadata.set(key, entry.slice(equals + 1));
    offset = next;
  }
  return metadata;
}

export async function readArchive(compressed: Buffer) {
  if (compressed.length > ARCHIVE_BYTES) fail("The download is larger than 16 MB.");
  const tar = await promisify(gunzip)(compressed, { maxOutputLength: UNPACKED_BYTES }).catch(() =>
    fail("The download is damaged or expands to more than 64 MB."));
  const entries: { name: string; data: Buffer | null }[] = [];
  const names = new Set<string>();
  let nextName: string | undefined;
  let finished = false;
  for (let offset = 0, count = 0; offset + BLOCK <= tar.length;) {
    const header = tar.subarray(offset, offset + BLOCK);
    if (header.every((byte) => byte === 0)) { finished = true; break; }
    if (++count > MAX_FILES) fail("The download contains too many files.");
    const expected = octal(header.subarray(148, 156));
    const actual = header.reduce((sum, byte, i) => sum + (i >= 148 && i < 156 ? 32 : byte), 0);
    if (expected !== actual) fail("The download contains a damaged file header.");
    const size = octal(header.subarray(124, 136));
    if (size > MAX_FILE_BYTES || offset + BLOCK + size > tar.length) fail("A file in the download is too large or incomplete.");
    const body = tar.subarray(offset + BLOCK, offset + BLOCK + size);
    offset += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
    const type = header[156];
    if (type === 103 || type === 120) {
      const info = pax(body);
      if (type === 103 && info.has("path")) fail("The download contains an unsafe file path.");
      if (type === 120) nextName = info.get("path");
      continue;
    }
    if (type !== 0 && type !== 48 && type !== 53) fail("The download contains a link or a special file.");
    const prefix = string(header.subarray(345, 500));
    const original = nextName ?? [prefix, string(header.subarray(0, 100))].filter(Boolean).join("/");
    nextName = undefined;
    const name = type === 53 ? original.replace(/\/$/, "") : original;
    // Repository archives may include harmless dotfiles, but their paths still need checking.
    const pathParts = name.split("/");
    if (name.length > 240 || pathParts.some((part) => !part || !isToolPath(part.replace(/^\.(?=[\w-])/, "_")) ||
      part === "." || part === "..") || (type === 53 && size !== 0)) fail("The download contains an unsafe file path.");
    const canonical = name.toLowerCase();
    if (names.has(canonical)) fail("The download contains two files with the same name.");
    names.add(canonical);
    if (pathParts.some((part) => part.startsWith("."))) continue;
    entries.push({ name, data: type === 53 ? null : body });
  }
  if (!finished || !entries.length || nextName) fail("The download does not contain a complete tool.");
  return entries;
}

export async function extractArchive(compressed: Buffer, target: string) {
  const files = await readArchive(compressed);
  for (const { name, data } of files) {
    const output = path.join(target, ...name.split("/"));
    if (data === null) await mkdir(output, { recursive: true });
    else {
      await mkdir(path.dirname(output), { recursive: true });
      await writeFile(output, data, { flag: "wx", mode: 0o600 });
    }
  }
  const top = new Set(files.map(({ name }) => name.split("/")[0]));
  const wrapper = top.size === 1 ? [...top][0] : undefined;
  return wrapper && files.some(({ name }) => name.startsWith(wrapper + "/")) ? path.join(target, wrapper) : target;
}
