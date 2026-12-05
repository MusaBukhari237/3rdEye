import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { constants, lstatSync, openSync, fstatSync, readFileSync, closeSync, realpathSync } from "node:fs";
import path from "node:path";
import { isToolPath } from "../../../../packages/tool-sdk/manifest.mjs";

export const FRAME_LIFETIME = 60 * 60_000;
const MAX_ASSET = 16 * 1024 * 1024;
const types: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png", ".jpeg": "image/jpeg", ".jpg": "image/jpeg", ".webp": "image/webp",
  ".avif": "image/avif", ".gif": "image/gif", ".svg": "image/svg+xml", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".woff": "font/woff", ".wav": "audio/wav", ".mp3": "audio/mpeg",
  ".mp4": "video/mp4", ".webm": "video/webm", ".wasm": "application/wasm", ".txt": "text/plain; charset=utf-8",
};

export function inside(root: string, candidate: string) {
  const relative = path.relative(root, candidate);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

export function safeFile(root: string, name: string): string | null {
  if (!isToolPath(name)) return null;
  try {
    const directory = realpathSync(root);
    let current = directory;
    for (const part of name.split("/")) {
      current = path.join(current, part);
      const stat = lstatSync(current, { throwIfNoEntry: false });
      if (!stat || stat.isSymbolicLink()) return null;
    }
    const stat = lstatSync(current);
    if (!stat.isFile() || stat.nlink !== 1 || !inside(directory, realpathSync(current))) return null;
    return current;
  } catch {
    return null;
  }
}

export function ancestors(start: string) {
  const directories: string[] = [];
  let directory = path.resolve(start);
  while (true) {
    directories.push(directory);
    const parent = path.dirname(directory);
    if (directory === parent) return directories;
    directory = parent;
  }
}

export function toolKitDir() {
  const options = [...ancestors(import.meta.dirname), ...ancestors(process.cwd())].flatMap((root) =>
    [path.join(root, "tool-kit"), path.join(root, "packages", "tool-sdk", "kit")]);
  return options.find((root) => safeFile(root, "v1.css")) ?? "";
}

export class FrameSigner {
  private readonly key = randomBytes(32);

  private signature(expiry: string, id: string, revision: string) {
    return createHmac("sha256", this.key).update(JSON.stringify([expiry, id, revision])).digest();
  }

  mint(id: string, revision: string, expiry = Date.now() + FRAME_LIFETIME) {
    const until = expiry.toString(36);
    return { token: until + "." + this.signature(until, id, revision).toString("base64url"),
      expires_at: new Date(expiry).toISOString() };
  }

  verify(token: string, id: string, revision: string) {
    const parsed = /^([0-9a-z]{1,11})\.([A-Za-z0-9_-]{43})$/.exec(token);
    if (!parsed) return false;
    const until = parsed[1]!;
    const mac = parsed[2]!;
    const claimed = Buffer.from(mac, "base64url");
    return claimed.toString("base64url") === mac && Number.parseInt(until, 36) > Date.now()
      && timingSafeEqual(claimed, this.signature(until, id, revision));
  }
}

function headers(extension: string, immutable: boolean) {
  return {
    "Content-Type": types[extension] ?? "application/octet-stream",
    "Access-Control-Allow-Origin": "*",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": immutable ? "public, max-age=3600" : "private, no-store",
    "Content-Security-Policy": [
      "sandbox allow-scripts allow-forms allow-popups allow-downloads",
      "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:", "font-src 'self'", "media-src 'self' blob:", "connect-src 'none'",
      "worker-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'self'",
    ].join("; "),
  };
}

export function asset(root: string, name: string, immutable = false): Response | null {
  const extension = path.posix.extname(name).toLowerCase();
  if (!Object.hasOwn(types, extension)) return null;
  const file = safeFile(root, name);
  if (!file) return null;
  let fd: number | undefined;
  try {
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_ASSET || stat.nlink !== 1) return null;
    const body = readFileSync(fd);
    return new Response(new Uint8Array(body), { headers: headers(extension, immutable) });
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function assetMissing() {
  return new Response("This tool page could not be opened. Go back and try again.", { status: 404, headers: headers(".txt", false) });
}
