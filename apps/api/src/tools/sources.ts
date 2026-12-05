import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import type { StoreTool, ToolManifest } from "@thirdeye/contract/tools";
import { z } from "zod";
import { readManifest } from "../../../../packages/tool-sdk/manifest.mjs";
import { badRequest, notFound } from "../errors.js";
import { fetchPage } from "../web/web.js";
import { ancestors, safeFile } from "./assets.js";
import { ARCHIVE_BYTES, extractArchive, MAX_FILES, MAX_FILE_BYTES, UNPACKED_BYTES } from "./archive.js";
import { toolID } from "./calls.js";

export const publicAddress = z.string().max(2048).refine((input) => {
  const url = URL.parse(input);
  return url && ["https:", "http:"].includes(url.protocol) && !url.username && !url.password && !url.hash;
});
const refName = z.string().max(150).regex(/^[a-zA-Z0-9][\w./-]*$/).refine((ref) => !ref.includes("..") && !ref.includes("//"));
export const sourceInput = z.discriminatedUnion("source", [
  z.object({ source: z.literal("builtin"), id: toolID }),
  z.object({ source: z.literal("store"), id: toolID }),
  z.object({ source: z.literal("repo"), repo: publicAddress, ref: refName.optional() }),
  z.object({ source: z.literal("folder"), path: z.string().max(1024).min(1) }),
]);
export type SourceInput = z.output<typeof sourceInput> | { source: "made"; id: string };
export type Inspection = { manifest: ToolManifest; warnings: string[]; size: number; fingerprint: string };
export type PackageInfo = Inspection & { root: string; build: boolean; repo: string; ref: string };

const FEATURED = ["mail", "whatsapp", "library", "calendar"];
const STORE_DEFAULT = "https://tools.3rdeye.app";
const STORE_TIMEOUT = 4500;

export function builtinDir() {
  if (process.env.TOOLS_DIR) return path.resolve(process.env.TOOLS_DIR);
  const options = [...ancestors(import.meta.dirname), ...ancestors(process.cwd())].map((dir) => path.join(dir, "tools"));
  return options.find((root) => {
    const stat = lstatSync(root, { throwIfNoEntry: false });
    return stat?.isDirectory() && !stat.isSymbolicLink() && readdirSync(root).some((id) => safeFile(path.join(root, id, "dist"), "tool.json"));
  }) ?? path.join(process.cwd(), "tools");
}

export function manifestAt(root: string) {
  const file = safeFile(root, "tool.json");
  if (!file || lstatSync(file).size > 64_000) throw badRequest("Add a small tool.json at the top of the tool.");
  try { return readManifest(JSON.parse(readFileSync(file, "utf8"))); }
  catch (error) { throw badRequest(error instanceof Error ? error.message : "Check tool.json."); }
}

export function packageEntries(manifest: ToolManifest) {
  return [manifest.server, manifest.page?.entry, manifest.setup?.entry, manifest.cover,
    ...manifest.widgets?.map(({ entry }) => entry) ?? [], ...manifest.screenshots ?? [],
    manifest.icon.includes(".") ? manifest.icon : undefined].filter((entry): entry is string => !!entry);
}

export function checkPackage(root: string, expected?: string) {
  const manifest = manifestAt(root);
  if (expected && manifest.id !== expected) throw badRequest("The tool's ID does not match the one you selected.");
  for (const file of packageEntries(manifest)) {
    if (!safeFile(root, file)) throw badRequest(`The tool is missing ${file}. Build it again and try again.`);
  }
  return manifest;
}

const allowedFile = /^[a-zA-Z0-9_][\w.-]*$/;
export function treeFiles(root: string) {
  const files: { relative: string; source: string; size: number }[] = [];
  let size = 0;
  let count = 0;
  function visit(directory: string, prefix = "") {
    const names = new Set<string>();
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (++count > MAX_FILES) throw badRequest("This tool contains too many files.");
      if (entry.isSymbolicLink()) throw badRequest("The tool contains a link. Replace it with a file and try again.");
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const canonical = entry.name.toLowerCase();
      if (names.has(canonical) || !allowedFile.test(entry.name)) throw badRequest("The tool contains an unsafe file name.");
      names.add(canonical);
      const relative = prefix + entry.name;
      if (relative.length > 230) throw badRequest("The tool contains a file name that is too long.");
      const source = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(source, relative + "/");
      else {
        const stat = lstatSync(source);
        if (!entry.isFile() || !stat.isFile() || stat.nlink !== 1 || !safeFile(root, relative)) throw badRequest("Use regular files in the tool folder.");
        if (stat.size > MAX_FILE_BYTES || (size += stat.size) > UNPACKED_BYTES) throw badRequest("A tool file is too large, or the tool is larger than 64 MB.");
        files.push({ relative, source, size: stat.size });
      }
    }
  }
  const directory = lstatSync(root, { throwIfNoEntry: false });
  if (!directory?.isDirectory() || directory.isSymbolicLink()) throw badRequest("Choose a real, readable tool folder.");
  visit(root);
  return { size, files: files.sort((a, b) => a.relative.localeCompare(b.relative, "en")) };
}

export function describe(root: string, repo: string, ref: string, id?: string): PackageInfo {
  const dist = path.join(root, "dist");
  const candidate = safeFile(dist, "tool.json") ? dist : root;
  const manifest = manifestAt(candidate);
  if (id && id !== manifest.id) throw badRequest("The tool's ID does not match the one you selected.");
  const build = packageEntries(manifest).some((file) => !safeFile(candidate, file));
  if (!build) checkPackage(candidate, id);
  const snapshot = treeFiles(candidate);
  const warnings: string[] = [];
  if (manifest.server) warnings.push("This tool runs a program on your machine. Add it only if you trust its maker.");
  if (manifest.permissions.includes("run")) warnings.push("This tool can start other programs with your account's access.");
  if (manifest.permissions.includes("network")) warnings.push("This tool can connect to other services. Check what it shares.");
  if (build) warnings.push("This tool needs to be built before 3rdEye can open it.");
  const hash = createHash("sha256").update(JSON.stringify([repo, ref, manifest.id]));
  for (const item of snapshot.files) hash.update(JSON.stringify([item.relative, item.size])).update(readFileSync(item.source));
  return { manifest, warnings, size: snapshot.size, fingerprint: hash.digest("hex"), root: candidate, build, repo, ref };
}

function address(repo: string) {
  let value = repo;
  if (/^[\w.-]+\/[\w.-]+$/.test(value)) value = `https://github.com/${value}`;
  const parsed = publicAddress.safeParse(value);
  if (!parsed.success) throw badRequest("Paste an http or https link to a public repository or a .tar.gz file.");
  return new URL(parsed.data);
}

const sha = (input: unknown): string => {
  if (typeof input === "string" && /^[a-f\d]{40}$/i.test(input)) return input;
  throw badRequest("This repository did not provide a commit. Check the link and try again.");
};
const json = async (url: string, signal?: AbortSignal) => JSON.parse((await fetchPage(url, { maxBytes: 256_000, timeoutMs: 10_000, signal })).body.toString()) as Record<string, unknown>;

export async function downloadRepository(repo: string, ref?: string, signal?: AbortSignal) {
  const url = address(repo);
  if (/\.(?:tar\.gz|tgz)$/i.test(url.pathname)) {
    const body = (await fetchPage(url.href, { maxBytes: ARCHIVE_BYTES, timeoutMs: 25_000, signal })).body;
    return { body, repo: url.href, ref: createHash("sha256").update(body).digest("hex") };
  }
  const segments = url.pathname.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "").split("/");
  if (segments.length < 2 || segments.some((part) => !/^[\w.-]+$/.test(part) || part === "." || part === "..")) throw badRequest("Paste the link to the repository's main page.");
  if (url.hostname === "github.com" && segments.length === 2) {
    const base = `https://api.github.com/repos/${segments.join("/")}`;
    const defaultBranch = ref ?? (await json(base, signal)).default_branch;
    if (typeof defaultBranch !== "string") throw badRequest("Could not find the repository's default branch.");
    const commit = /^[a-f\d]{40}$/i.test(defaultBranch) ? defaultBranch : sha((await json(`${base}/commits/${encodeURIComponent(defaultBranch)}`, signal)).sha);
    const body = (await fetchPage(`https://codeload.github.com/${segments.join("/")}/tar.gz/${commit}`,
      { maxBytes: ARCHIVE_BYTES, timeoutMs: 25_000, signal })).body;
    return { body, repo: url.href.replace(/\/$/, ""), ref: commit };
  }
  if (url.hostname === "gitlab.com" && !segments.includes("-")) {
    const base = `https://gitlab.com/api/v4/projects/${encodeURIComponent(segments.join("/"))}`;
    const defaultBranch = ref ?? (await json(base, signal)).default_branch;
    if (typeof defaultBranch !== "string") throw badRequest("Could not find the repository's default branch.");
    const commit = /^[a-f\d]{40}$/i.test(defaultBranch) ? defaultBranch : sha((await json(`${base}/repository/commits/${encodeURIComponent(defaultBranch)}`, signal)).id);
    const body = (await fetchPage(`${base}/repository/archive.tar.gz?sha=${commit}`,
      { maxBytes: ARCHIVE_BYTES, timeoutMs: 25_000, signal })).body;
    return { body, repo: url.href.replace(/\/$/, ""), ref: commit };
  }
  throw badRequest("Use a GitHub, GitLab or public .tar.gz link.");
}

export class ToolSources {
  readonly builtins = builtinDir();
  readonly made: string;
  private readonly temp: string;
  private catalog?: { at: number; items: StoreTool[] };

  constructor(data: string) {
    this.temp = path.join(data, "tools-incoming");
    this.made = path.join(data, "tools-made");
  }

  builtinEntries(): StoreTool[] {
    let names: string[];
    try { names = readdirSync(this.builtins); } catch { return []; }
    const rank = (id: string) => FEATURED.includes(id) ? FEATURED.indexOf(id) : FEATURED.length;
    return names.filter((id) => toolID.safeParse(id).success).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).flatMap((id) => {
      try {
        const manifest = checkPackage(path.join(this.builtins, id, "dist"), id);
        const url = (file: string) => `/t/catalog/${id}/${file}`;
        return [{ id, manifest, cover_url: manifest.cover ? url(manifest.cover) : "",
          screenshots: (manifest.screenshots ?? []).map(url), repo: "builtin", ref: manifest.version,
          installed: false, featured: FEATURED.includes(id), updated: "" }];
      } catch { return []; }
    });
  }

  private async remote() {
    if (this.catalog && Date.now() - this.catalog.at < 120_000) return this.catalog.items;
    const url = new URL("api/tools", (process.env.STORE_URL ?? STORE_DEFAULT).replace(/\/?$/, "/"));
    try {
      const data: unknown = JSON.parse((await fetchPage(url.href, { maxBytes: 2_000_000, timeoutMs: STORE_TIMEOUT })).body.toString("utf8"));
      const metadata = z.object({ id: toolID, manifest: z.unknown(), cover_url: z.union([publicAddress, z.literal("")]),
        screenshots: z.array(publicAddress).max(12), repo: z.string().max(2048), ref: refName,
        featured: z.boolean(), updated: z.string().max(50) });
      if (!Array.isArray(data)) throw new Error("Tool list missing");
      const items = data.slice(0, 180).flatMap((item): StoreTool[] => {
        const parsed = metadata.safeParse(item);
        if (!parsed.success) return [];
        try {
          const manifest = readManifest(parsed.data.manifest);
          if (manifest.id !== parsed.data.id) return [];
          address(parsed.data.repo);
          return [{ ...parsed.data, manifest, installed: false }];
        } catch { return []; }
      });
      this.catalog = { at: Date.now(), items };
      return items;
    } catch {
      return this.catalog?.items ?? [];
    }
  }

  async list() {
    const builtins = this.builtinEntries();
    const known = new Set(builtins.map(({ id }) => id));
    return [...builtins, ...(await this.remote()).filter(({ id }) => !known.has(id))];
  }

  async get(id: string) {
    const item = this.builtinEntries().find((item) => item.id === id) ?? (await this.remote()).find((item) => item.id === id);
    if (!item) throw notFound("Tool in the store");
    return item;
  }

  async withPackage<T>(input: SourceInput, action: (packageInfo: PackageInfo) => Promise<T> | T, signal?: AbortSignal): Promise<T> {
    if (input.source === "builtin") return action(describe(path.join(this.builtins, input.id, "dist"), "", "", input.id));
    if (input.source === "made") return action(describe(path.join(this.made, input.id), "", "", input.id));
    if (input.source === "folder") return action(describe(path.resolve(input.path), "", ""));
    const item = input.source === "store" ? await this.get(input.id) : undefined;
    if (item?.repo === "builtin") return this.withPackage({ source: "builtin", id: item.id }, action, signal);
    const repo = input.source === "repo" ? input.repo : item!.repo;
    const ref = input.source === "repo" ? input.ref : item!.ref;
    const downloaded = await downloadRepository(repo, ref, signal);
    await mkdir(this.temp, { recursive: true, mode: 0o700 });
    const directory = await mkdtemp(path.join(this.temp, "read-"));
    try {
      const root = await extractArchive(downloaded.body, directory);
      return await action(describe(root, downloaded.repo, downloaded.ref, item?.id));
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}
