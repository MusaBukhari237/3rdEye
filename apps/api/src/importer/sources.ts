import { createHash } from "node:crypto";
import { constants, copyFileSync, existsSync, lstatSync, mkdtempSync, openSync, closeSync,
  readSync, readdirSync, realpathSync, rmSync, fstatSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import type { ImportSource } from "@thirdeye/contract/live";
import Database from "better-sqlite3";
import { badRequest } from "../errors.js";
import { isReadable, LOCAL_TEXT_BYTES } from "./text.js";

export type Source = ImportSource & { files: string[]; root: string };
type Options = { home?: string; env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; exclude?: string };
const stat = (file: string) => lstatSync(file, { throwIfNoEntry: false });
const skip = /^(?:\.(?!cursorrules$)|node_modules$|vendor$|credentials(?:\.|$)|secrets?(?:\.|$)|auth(?:\.|$)|id_(?:rsa|dsa|ed25519)(?:\.|$))/i;
const within = (folder: string, file: string) => {
  const relative = path.relative(folder, file);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
};

export function folderPath(file: string) {
  if (!path.isAbsolute(file) || /^[/\\]{2}/.test(file) || path.parse(file).root === file || !stat(file)?.isDirectory()) {
    throw badRequest("Choose a folder of notes on this computer");
  }
  const actual = realpathSync(file);
  if (path.parse(actual).root === actual) throw badRequest("Choose a smaller folder of notes");
  return actual;
}

function children(dir: string): string[] {
  try {
    if (!stat(dir)?.isDirectory()) return [];
    return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.isSymbolicLink() && !skip.test(entry.name))
      .slice(0, 180).map((entry) => path.join(dir, entry.name));
  } catch { return []; }
}

export function readLocal(file: string, max: number, root = path.dirname(file)) {
  const stats = stat(file);
  if (!stats?.isFile() || !within(realpathSync(root), realpathSync(file))) throw badRequest("This file moved or is outside the chosen folder");
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const actual = fstatSync(fd);
    if (!actual.isFile() || actual.size > max) throw badRequest("This file is too large. Add a smaller export.");
    const result = Buffer.alloc(actual.size);
    let read = 0;
    while (read < result.length) {
      const count = readSync(fd, result, read, result.length - read, read);
      if (!count) break;
      read += count;
    }
    return result.subarray(0, read);
  } finally {
    closeSync(fd);
  }
}

export function listed(dir: string, suffix = isReadable, depth = 5): string[] {
  let root: string;
  try { root = folderPath(dir); } catch { return []; }
  const files: string[] = [];
  let visited = 0;
  const walk = (dir: string, level: number) => {
    let entries;
    try {
      if (!stat(dir)?.isDirectory() || !within(root, realpathSync(dir))) return;
      entries = readdirSync(dir, { withFileTypes: true });
    } catch { return; }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (++visited > 6_000 || files.length >= 400) return;
      if (skip.test(entry.name) || entry.isSymbolicLink()) continue;
      const file = path.join(dir, entry.name);
      if (entry.isFile() && suffix(entry.name)) files.push(file);
      if (entry.isDirectory() && level > 0) walk(file, level - 1);
    }
  };
  walk(root, depth);
  return files;
}

const tryJson = (file: string) => {
  try { return JSON.parse(readLocal(file, LOCAL_TEXT_BYTES).toString("utf8")) as Record<string, unknown>; }
  catch { return {}; }
};

function fileRoots(file: string) {
  try {
    const candidate = folderPath(file);
    return [candidate];
  } catch { return []; }
}

export function discover({ home = homedir(), env = process.env, platform = process.platform, exclude }: Options = {}): Source[] {
  home = path.resolve(home);
  const sources: Source[] = [];
  const config = platform === "win32" ? env.APPDATA ?? path.join(home, "AppData", "Roaming") : platform === "darwin"
    ? path.join(home, "Library", "Application Support") : env.XDG_CONFIG_HOME ?? path.join(home, ".config");
  const local = env.LOCALAPPDATA ?? path.join(home, "AppData", "Local");
  const file = (at: string) => { try { return stat(at)?.isFile() ? [at] : []; } catch { return []; } };
  const md = (name: string) => /\.(?:md|mdc|txt)$/i.test(name);
  const selectedFiles = (root: string, ...names: string[]) => names.flatMap((name) => file(path.join(root, name)));
  const blocked = exclude ? path.resolve(exclude) : "";
  const add = (kind: Source["kind"], name: string, root: string, files: string[]) => {
    const paths = [...new Set(files)].filter((file) => !blocked || !within(blocked, path.resolve(file))).sort();
    if (!paths.length) return;
    const id = `${kind}:${createHash("sha256").update(root).digest("hex").slice(0, 16)}`;
    if (sources.some((source) => source.id === id)) return;
    sources.push({ id, name, kind, root, files: paths, where: root, count: paths.length,
      detail: kind === "sticky_notes" ? "Windows Sticky Notes" : `${paths.length} ${paths.length === 1 ? "file" : "files"}`, suggested: false });
  };
  const claude = env.CLAUDE_CONFIG_DIR ?? path.join(home, ".claude");
  const codex = env.CODEX_HOME ?? path.join(home, ".codex");
  const hermes = env.HERMES_HOME ?? path.join(home, ".hermes");
  const gemini = env.GEMINI_HOME ?? path.join(home, ".gemini");
  const projects = [
    home,
    ...Object.keys(tryJson(path.join(home, ".claude.json")).projects ?? {}).slice(0, 100).flatMap(fileRoots),
    ...["Projects", "Developer", "Development", "Documents", "Repos", "source", "dev", "code"].flatMap((dir) => {
      const root = path.join(home, dir);
      return [...fileRoots(root), ...children(root)];
    }),
  ];
  const roots = [...new Set(projects)].filter((root) => !blocked || !within(blocked, root));
  add("claude", "Claude Code", claude, [
    ...selectedFiles(claude, "CLAUDE.md"),
    ...children(path.join(claude, "projects")).flatMap((project) => listed(path.join(project, "memory"), md, 3)),
    ...roots.flatMap((project) => selectedFiles(project, "CLAUDE.md", ".claude/CLAUDE.md")),
  ]);
  add("codex", "Codex", codex, [
    ...selectedFiles(codex, "AGENTS.md", "AGENTS.override.md"),
    ...listed(path.join(codex, "memories"), md),
    ...roots.flatMap((project) => selectedFiles(project, "AGENTS.md", "AGENTS.override.md")),
  ]);
  add("hermes", "Hermes", hermes, [
    ...selectedFiles(hermes, "SOUL.md", "AGENTS.md", "MEMORY.md"), ...listed(path.join(hermes, "memories"), md),
  ]);
  add("folder", "Gemini", gemini, [
    ...selectedFiles(gemini, "GEMINI.md"), ...listed(path.join(gemini, "memories"), md),
    ...roots.flatMap((project) => selectedFiles(project, "GEMINI.md", ".gemini/GEMINI.md")),
  ]);
  const cursor = path.join(home, ".cursor");
  add("cursor", "Cursor", cursor, [
    ...listed(path.join(cursor, "rules"), md),
    ...roots.flatMap((root) => [...selectedFiles(root, ".cursorrules"), ...listed(path.join(root, ".cursor", "rules"), md)]),
  ]);
  const vaults = tryJson(path.join(config, "obsidian", "obsidian.json")).vaults;
  if (vaults && typeof vaults === "object") {
    for (const value of Object.values(vaults).slice(0, 100)) {
      if (!value || typeof value.path !== "string") continue;
      for (const root of fileRoots(value.path)) add("obsidian", `Obsidian: ${path.basename(root)}`, root, listed(root, md));
    }
  }
  if (platform === "win32") {
    const sticky = path.join(local, "Packages", "Microsoft.MicrosoftStickyNotes_8wekyb3d8bbwe", "LocalState");
    add("sticky_notes", "Sticky Notes", sticky, selectedFiles(sticky, "plum.sqlite"));
  }
  return sources;
}

export function readSticky(file: string) {
  const dir = mkdtempSync(path.join(tmpdir(), "thirdeye-sticky-"));
  const copy = path.join(dir, "plum.sqlite");
  try {
    if ((stat(file)?.size ?? Infinity) > 32 * 1024 * 1024) throw badRequest("These Sticky Notes are too large to import together");
    copyFileSync(file, copy, constants.COPYFILE_EXCL);
    const wal = stat(file + "-wal");
    if (wal?.isFile() && wal.size <= 32 * 1024 * 1024) copyFileSync(file + "-wal", copy + "-wal", constants.COPYFILE_EXCL);
    const db = new Database(copy, { fileMustExist: true });
    try {
      return (db.prepare("SELECT substr(Text, 1, 20000) AS text FROM Note WHERE Text IS NOT NULL LIMIT 400").all() as { text: string }[])
        .map(({ text }) => text.replace(/\\id=[\da-f-]+\s*/gi, ""));
    } finally { db.close(); }
  } finally {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
}
