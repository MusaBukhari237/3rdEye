import { mkdirSync } from "node:fs";
import path from "node:path";
import Sqlite from "better-sqlite3";
import type { StoreTool, ToolManifest } from "@thirdeye/contract/tools";
import { isToolPath, readManifest } from "@thirdeye/tool-sdk/manifest";
import { readArchive } from "../../api/src/tools/archive.js";
import { downloadRepository } from "../../api/src/tools/sources.js";

type Row = { id: string; manifest: string; repo: string; ref: string; request_ref: string; hidden: number; featured: number;
  updated: string; cover: string; screenshots: string; overrides: string };
type Asset = { name: string; mime: string; bytes: Buffer };
type Edits = Partial<Pick<ToolManifest, "name" | "tagline" | "about" | "category">>;

function open() {
  const file = process.env.MARKET_DB ?? path.resolve("data", "market.db");
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
  const db = new Sqlite(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS tools (
      id TEXT PRIMARY KEY, manifest TEXT NOT NULL, repo TEXT NOT NULL, ref TEXT NOT NULL,
      request_ref TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0, featured INTEGER NOT NULL DEFAULT 0,
      updated TEXT NOT NULL, cover TEXT NOT NULL, screenshots TEXT NOT NULL, overrides TEXT NOT NULL DEFAULT '{}'
    );
    CREATE TABLE IF NOT EXISTS assets (
      id TEXT NOT NULL REFERENCES tools(id) ON DELETE CASCADE, name TEXT NOT NULL,
      mime TEXT NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY (id, name)
    );
  `);
  return db;
}

let database: ReturnType<typeof open> | undefined;
const db = () => database ??= open();
const idPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const checkID = (id: string) => id.length <= 48 && idPattern.test(id);

function asTool(row: Row, origin: string): StoreTool {
  const asset = (name: string) => origin + "/api/assets/" + encodeURIComponent(row.id) + "/" + encodeURIComponent(name);
  const manifest = readManifest({ ...JSON.parse(row.manifest), ...JSON.parse(row.overrides) });
  return { id: row.id, manifest, cover_url: row.cover ? asset(row.cover) : "", screenshots: (JSON.parse(row.screenshots) as string[]).map(asset),
    repo: row.repo, ref: row.ref, installed: false, featured: !!row.featured, updated: row.updated };
}

export function list(origin: string, all = false) {
  const rows = db().prepare(`SELECT * FROM tools ${all ? "" : "WHERE hidden = 0"} ORDER BY featured DESC, updated DESC, id`).all() as Row[];
  return rows.map((row) => ({ ...asTool(row, origin), ...(all ? { hidden: !!row.hidden } : {}) }));
}

export function get(id: string, origin: string) {
  const row = db().prepare("SELECT * FROM tools WHERE id = ? AND hidden = 0").get(id) as Row | undefined;
  return row && asTool(row, origin);
}

export function image(id: string, name: string) {
  if (!checkID(id) || !isToolPath(name) || name.includes("/")) return;
  return db().prepare("SELECT a.mime, a.bytes FROM assets a JOIN tools t ON t.id = a.id WHERE a.id = ? AND a.name = ? AND t.hidden = 0")
    .get(id, name) as Pick<Asset, "mime" | "bytes"> | undefined;
}

function raster(bytes: Buffer) {
  if (bytes.length > 4_000_000) throw new Error("Keep each picture smaller than 4 MB.");
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (["GIF87a", "GIF89a"].includes(bytes.toString("ascii", 0, 6))) return "image/gif";
  if (bytes.toString("ascii", 4, 12) === "ftypavif") return "image/avif";
  throw new Error("Use WebP, PNG, JPG, GIF or AVIF for the pictures.");
}

export async function inspect(repo: string, ref?: string) {
  const url = URL.parse(repo);
  if (!url || url.protocol !== "https:" || url.search || url.hash || url.username || url.password) {
    throw new Error("Paste a public HTTPS repository link.");
  }
  if (ref && (!/^[a-z0-9][\w./-]{0,120}$/i.test(ref) || ref.includes(".."))) throw new Error("Use a branch, tag or commit for the version.");
  const download = await downloadRepository(repo, ref, AbortSignal.timeout(30_000));
  const entries = (await readArchive(download.body)).filter((entry) => entry.data !== null);
  const top = new Set(entries.map(({ name }) => name.split("/")[0]));
  const first = [...top][0];
  const wrapper = top.size === 1 && first && entries.some(({ name }) => name.startsWith(first + "/")) ? first + "/" : "";
  const files = new Map(entries.map(({ name, data }) => [name.slice(wrapper.length), data!]));
  const manifestRoot = files.has("dist/tool.json") ? "dist/" : "";
  const bytes = files.get(manifestRoot + "tool.json");
  if (!bytes || bytes.length > 64_000) throw new Error("The repository needs a small tool.json at its root or in dist.");
  const manifest = readManifest(JSON.parse(bytes.toString("utf8")));
  const assets: Asset[] = [];
  let total = 0;
  function add(file: string, name: string) {
    const bytes = files.get(manifestRoot + file) ?? files.get(file) ?? files.get("src/" + file);
    if (!bytes) throw new Error(`The repository is missing ${file}.`);
    if ((total += bytes.length) > 12_000_000) throw new Error("Keep the cover and screenshots under 12 MB together.");
    const mime = raster(bytes);
    const extension = mime === "image/jpeg" ? "jpg" : mime.slice(6);
    const filename = name + "." + extension;
    assets.push({ name: filename, bytes, mime });
    return filename;
  }
  const cover = manifest.cover ? add(manifest.cover, "cover") : "";
  const screenshots = (manifest.screenshots ?? []).map((file, index) => add(file, "screenshot-" + (index + 1)));
  return { ...download, manifest, cover, screenshots, assets };
}

export async function publish(repo: string, ref?: string, expectedID?: string) {
  const entry = await inspect(repo, ref);
  const id = entry.manifest.id;
  if (expectedID && expectedID !== id) throw new Error("That repository now uses a different tool ID.");
  const previous = db().prepare("SELECT repo FROM tools WHERE id = ?").get(id) as Pick<Row, "repo"> | undefined;
  if (previous && previous.repo !== entry.repo) throw new Error("Another repository already uses this tool ID.");
  db().transaction(() => {
    db().prepare(`INSERT INTO tools (id, manifest, repo, ref, request_ref, updated, cover, screenshots) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET manifest=excluded.manifest, ref=excluded.ref, request_ref=excluded.request_ref,
      updated=excluded.updated, cover=excluded.cover, screenshots=excluded.screenshots`)
      .run(id, JSON.stringify(entry.manifest), entry.repo, entry.ref, ref ?? "", new Date().toISOString(), entry.cover,
        JSON.stringify(entry.screenshots));
    db().prepare("DELETE FROM assets WHERE id = ?").run(id);
    const add = db().prepare("INSERT INTO assets (id, name, mime, bytes) VALUES (?, ?, ?, ?)");
    for (const asset of entry.assets) add.run(id, asset.name, asset.mime, asset.bytes);
  })();
  return id;
}

function row(id: string) {
  if (!checkID(id)) throw new Error("Choose a tool.");
  const row = db().prepare("SELECT * FROM tools WHERE id = ?").get(id) as Row | undefined;
  if (!row) throw new Error("That tool could not be found.");
  return row;
}

export async function refresh(id: string) {
  const current = row(id);
  return publish(current.repo, current.request_ref || undefined, id);
}

export function edit(id: string, fields: Edits, flags: { hidden: boolean; featured: boolean }) {
  const current = row(id);
  readManifest({ ...JSON.parse(current.manifest), ...fields });
  db().prepare("UPDATE tools SET overrides = ?, hidden = ?, featured = ? WHERE id = ?")
    .run(JSON.stringify(fields), Number(flags.hidden), Number(flags.featured), id);
}

export function remove(id: string) {
  row(id);
  db().prepare("DELETE FROM tools WHERE id = ?").run(id);
}

export function origin(request: Request) {
  const explicit = process.env.MARKET_PUBLIC_URL?.trim();
  const url = new URL(explicit || request.url);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Set the store's public address.");
  return url.origin;
}
