import { createHash, randomUUID } from "node:crypto";
import {
  closeSync, constants, cpSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync,
  rmdirSync, unlinkSync, writeFileSync,
} from "node:fs";
import path from "node:path";
import type { Activity, MemoryGraph, MemoryLink, MemoryNode, MemoryNote } from "@thirdeye/contract";
import { badRequest, HttpError, notFound } from "../errors.js";
import { VaultHistory, type NoteMove } from "./history.js";
import { linkResolver, noteLinks, rewriteLinks } from "./links.js";

type Actor = Activity["actor"];
type Snapshot = Record<string, string | null>;
type Folders = Record<string, boolean>;
export type NoteChanges = { before: Snapshot; after: Snapshot; folders?: { before: Folders; after: Folders } };
const HIDDEN = new Set([".git", ".obsidian", ".opencode", ".trash", ".stignore", ".stfolder", ".stversions"]);
const MAX_NOTE = 1024 * 1024;
const markdown = (name: string) => /\.md$/i.test(name);
const digest = (data: Buffer) => createHash("sha256").update(data).digest("hex");

export class NoteConflict extends HttpError {
  constructor(readonly current: MemoryNote | null) {
    super(409, "This note changed since it was opened");
  }
}

function exists(file: string) {
  return lstatSync(file, { throwIfNoEntry: false });
}

function validComponent(part: string): boolean {
  return Boolean(part) && part !== "." && part !== ".." && !HIDDEN.has(part.toLowerCase())
    && !/\.sync-conflict-|^\.(?:[^/]+-write-|syncthing\.)/i.test(part)
    && !/[\\/:*?"<>|\x00-\x1f]|[. ]$/.test(part)
    && !/^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(part);
}

function titleOf(name: string, content: string): string {
  return /^#\s+([^\r\n]+)/m.exec(content)?.[1]?.trim().slice(0, 200) || path.posix.basename(name).slice(0, -3);
}

function within(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

export class MemoryVault {
  private root: string | undefined;
  private history: VaultHistory | undefined;

  constructor(private readonly vaultDir: string, private readonly dataDir: string) {}

  seed(seedDir: string): boolean {
    const directory = this.directory;
    if (readdirSync(directory).length) return false;
    const source = realpathSync(seedDir);
    if (within(source, directory) || within(directory, source)) throw new Error("The vault seed must be outside the vault");
    cpSync(source, directory, { recursive: true, force: false,
      filter: (file) => (file === source || validComponent(path.basename(file))) && !lstatSync(file).isSymbolicLink() });
    return true;
  }

  private get directory(): string {
    if (!this.root) {
      const existing = exists(this.vaultDir);
      if (existing?.isSymbolicLink()) throw badRequest("The vault cannot be a symlink");
      mkdirSync(this.vaultDir, { recursive: true });
      this.root = realpathSync(this.vaultDir);
    }
    const current = exists(this.root);
    if (!current?.isDirectory() || current.isSymbolicLink()) throw badRequest("The vault is unavailable");
    return this.root;
  }

  private get git(): VaultHistory {
    if (!this.history) {
      mkdirSync(this.dataDir, { recursive: true });
      const gitDir = path.join(realpathSync(this.dataDir), "vault-history");
      if (within(this.directory, gitDir) || within(gitDir, this.directory) || exists(gitDir)?.isSymbolicLink()) {
        throw new Error("The vault history directory must be outside the vault");
      }
      this.history = new VaultHistory(this.directory, gitDir);
    }
    return this.history;
  }

  private locate(name: string, create = false, trash = false, kind: "note" | "file" | "folder" | "entry" = "note"): string {
    const parts = name.split("/");
    if (trash && parts[0] === ".trash") parts.shift();
    if (name.length > 1000 || !parts.every((part) => validComponent(part) && Buffer.byteLength(part) <= 255)
      || (kind === "note" && !markdown(parts.at(-1) ?? ""))) {
      throw badRequest(kind === "note" ? "Use a vault-relative Markdown path with '/' separators" : "Use a path inside the vault with '/' separators");
    }
    const final = parts.pop()!;
    if (trash) parts.unshift(".trash");
    let dir = this.directory;
    for (const part of parts) {
      dir = path.join(dir, part);
      const stats = exists(dir);
      if (stats && (stats.isSymbolicLink() || !stats.isDirectory())) throw badRequest("Unsafe vault folder");
      if (!stats && create) mkdirSync(dir, { mode: 0o775 });
    }
    const full = path.join(dir, final);
    const stats = exists(full);
    if (stats && (stats.isSymbolicLink() || (kind === "folder" ? !stats.isDirectory() :
      kind === "entry" ? !stats.isDirectory() && !stats.isFile() : !stats.isFile()))) {
      throw badRequest(kind === "folder" ? "Unsafe vault folder" : "Unsafe vault file");
    }
    if (stats && path.relative(this.directory, realpathSync(full)).split(path.sep).join("/") !== name) {
      throw badRequest("Use the exact path shown in the vault");
    }
    return full;
  }

  private contents(name: string, kind: "note" | "file" = "note"): { data: Buffer; updated: string } | undefined {
    const full = this.locate(name, false, false, kind);
    if (!exists(full)) return undefined;
    let fd: number;
    try {
      fd = openSync(full, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
    try {
      if (!within(this.directory, realpathSync(full))) throw badRequest("Unsafe vault file");
      return { data: readFileSync(fd), updated: lstatSync(full).mtime.toISOString() };
    } finally {
      closeSync(fd);
    }
  }

  tree(): MemoryNode[] {
    const nodes: MemoryNode[] = [];
    const visit = (dir: string, prefix: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!validComponent(entry.name)) continue;
        const file = path.join(dir, entry.name);
        const stats = exists(file);
        if (!stats || stats.isSymbolicLink() || (!stats.isDirectory() && !stats.isFile()) || !within(this.directory, realpathSync(file))) continue;
        const name = prefix + entry.name;
        const kind = stats.isDirectory() ? "folder" : markdown(entry.name) ? "note" : "file";
        nodes.push({ path: name, name: entry.name, kind, updated: stats.mtime.toISOString() });
        if (kind === "folder") visit(file, name + "/");
      }
    };
    visit(this.directory, "");
    return nodes.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  }

  private notes() {
    const notes = new Map<string, { data: Buffer; updated: string }>();
    for (const node of this.tree()) {
      if (node.kind !== "note" || node.path.length > 1000) continue;
      const note = this.contents(node.path);
      if (note) notes.set(node.path, note);
    }
    return notes;
  }

  standingRules(): string | undefined {
    return this.sourceText("10-me/rules.md")?.slice(0, 6000);
  }

  sourceText(name: string): string | undefined {
    return this.contents(name)?.data.toString("utf8");
  }

  syncExternal(): boolean {
    return this.git.commit(new Map([...this.notes()].map(([name, note]) => [name, note.data])), "external", "Sync vault edits", { scan: true });
  }

  private links() {
    const notes = this.notes();
    const resolve = linkResolver(notes.keys());
    const links: { from: string; to: string; excerpt: string }[] = [];
    for (const [from, { data }] of notes) {
      const text = data.toString("utf8");
      const seen = new Set<string>();
      for (const { to, offset } of noteLinks(text, from, resolve)) {
        if (seen.has(to)) continue;
        seen.add(to);
        links.push({ from, to, excerpt: text.slice(Math.max(0, offset - 70), offset + 100).trim() });
      }
    }
    return { notes, links };
  }

  read(name: string): MemoryNote {
    this.locate(name);
    const { notes, links } = this.links();
    const data = notes.get(name);
    if (!data) throw notFound("Note");
    const content = data.data.toString("utf8");
    return {
      path: name, title: titleOf(name, content), content, updated: data.updated, hash: digest(data.data),
      backlinks: links.filter(({ to }) => to === name).map(({ from, excerpt }) => ({
        path: from, title: titleOf(from, notes.get(from)!.data.toString("utf8")), excerpt,
      })),
    };
  }

  search(query: string): MemoryLink[] {
    const target = query.trim().toLowerCase();
    if (!target) return [];
    const results: MemoryLink[] = [];
    for (const [name, { data }] of this.notes()) {
      const text = data.toString("utf8");
      const match = text.toLowerCase().indexOf(target);
      if (match === -1 && !name.toLowerCase().includes(target)) continue;
      results.push({ path: name, title: titleOf(name, text),
        excerpt: text.slice(Math.max(0, match - 60), Math.max(0, match) + 140).trim() });
      if (results.length === 200) break;
    }
    return results;
  }

  graph(): MemoryGraph {
    const { notes, links } = this.links();
    const counts = new Map<string, number>();
    for (const { from, to } of links) {
      for (const name of new Set([from, to])) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return {
      nodes: [...notes].map(([name, { data, updated }]) => ({
        path: name, title: titleOf(name, data.toString()), links: counts.get(name) ?? 0,
        folder: name.includes("/") ? path.posix.dirname(name) : "", updated,
      })),
      edges: links.map(({ from, to }) => [from, to]),
    };
  }

  private atomic(name: string, data: Buffer, trash = false, expected?: string | null): void {
    const full = this.locate(name, true, trash, "file");
    const temp = path.join(path.dirname(full), `.thirdeye-write-${randomUUID()}`);
    try {
      writeFileSync(temp, data, { flag: "wx", mode: exists(full)?.mode ?? 0o664 });
      this.locate(name, false, trash, "file");
      if (expected !== undefined) this.verify({ [name]: expected }, "The note changed while it was being saved");
      renameSync(temp, full);
    } finally {
      if (exists(temp)) unlinkSync(temp);
    }
  }

  private snapshot(name: string): string | null {
    return this.contents(name, "file")?.data.toString("base64") ?? null;
  }

  private verify(expected: Snapshot, message: string): void {
    for (const [name, data] of Object.entries(expected)) {
      if (this.snapshot(name) !== data) throw new HttpError(409, message);
    }
  }

  private apply(changes: NoteChanges, actor: Actor, message: string, move?: NoteMove): void {
    const { before, after, folders } = changes;
    this.verify(before, "Vault edits happened while this change was being prepared");
    for (const [name, expected] of Object.entries(folders?.before ?? {})) {
      if (!!exists(this.locate(name, false, false, "folder")) !== expected) {
        throw new HttpError(409, "A folder changed while this change was being prepared");
      }
    }
    const applied: string[] = [];
    const made: string[] = [];
    const removed: string[] = [];
    const put = (name: string, value: string | null, expected: string | null) => {
      if (value !== null) this.atomic(name, Buffer.from(value, "base64"), false, expected);
      else {
        const full = this.locate(name, false, false, "file");
        if (exists(full)) unlinkSync(full);
      }
    };
    try {
      for (const name of Object.keys(folders?.after ?? {}).sort()) {
        if (folders!.after[name] && !folders!.before[name]) {
          mkdirSync(this.locate(name, false, false, "folder"), { mode: 0o775 });
          made.push(name);
        }
      }
      // Write replacements first so a partial move never deletes the only working copy.
      const entries = Object.entries(after).sort((a, b) => Number(a[1] === null) - Number(b[1] === null));
      for (const [name, value] of entries) {
        if (before[name] === value) continue;
        this.verify({ [name]: before[name] ?? null }, "Vault edits happened while this change was being applied");
        put(name, value, before[name] ?? null);
        applied.push(name);
      }
      for (const name of Object.keys(folders?.after ?? {}).sort().reverse()) {
        if (folders!.before[name] && !folders!.after[name]) {
          try { rmdirSync(this.locate(name, false, false, "folder")); }
          catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOTEMPTY") throw new HttpError(409, "A folder has new items");
            throw error;
          }
          removed.push(name);
        }
      }
      this.git.commit(new Map(applied.filter(markdown).map((name) => [name, after[name] === null ? null : Buffer.from(after[name]!, "base64")])),
        actor, message, { move });
    } catch (error) {
      // Avoid clobbering an edit made directly in the folder while we were rolling back.
      for (const name of removed.reverse()) mkdirSync(this.locate(name, false, false, "folder"), { recursive: true });
      for (const name of applied.reverse()) {
        if (this.snapshot(name) === after[name]) put(name, before[name] ?? null, after[name] ?? null);
      }
      for (const name of made.reverse()) {
        try { rmdirSync(this.locate(name, false, false, "folder")); } catch { /* Keep any new edits. */ }
      }
      throw error;
    }
  }

  write(name: string, content: string, baseHash?: string | null, actor: Actor = "me"): { note: MemoryNote; changes: NoteChanges } {
    this.locate(name);
    const data = Buffer.from(content, "utf8");
    if (data.length > MAX_NOTE) throw new HttpError(413, "Markdown notes can be up to 1 MB");
    this.syncExternal();
    const current = this.contents(name);
    if (baseHash !== undefined && (current ? digest(current.data) : null) !== baseHash) {
      throw new NoteConflict(current ? this.read(name) : null);
    }
    const changes = { before: { [name]: current?.data.toString("base64") ?? null },
      after: { [name]: data.toString("base64") } };
    this.apply(changes, actor, `Save ${name}`);
    return { note: this.read(name), changes };
  }

  append(name: string, text: string, actor: Actor): ReturnType<MemoryVault["write"]> {
    const current = this.contents(name);
    const existing = current?.data.toString("utf8") ?? "";
    if (current && !Buffer.from(existing).equals(current.data)) throw badRequest("This note is not valid UTF-8");
    const separator = !existing || existing.endsWith("\n") ? "" : "\n";
    return this.write(name, existing + separator + text, current ? digest(current.data) : null, actor);
  }

  trash(name: string, actor: Actor = "me"): NoteChanges {
    this.locate(name);
    this.syncExternal();
    const data = this.snapshot(name);
    if (data === null) throw notFound("Note");
    const archived = `.trash/${randomUUID()}/${name}`;
    this.atomic(archived, Buffer.from(data, "base64"), true);
    const changes = { before: { [name]: data }, after: { [name]: null } };
    this.apply(changes, actor, `Trash ${name}`);
    return changes;
  }

  move(from: string, to: string): MemoryNote {
    this.locate(from);
    return this.relocate(from, to).note!;
  }

  private missingParents(name: string) {
    const parts = name.split("/").slice(0, -1);
    return parts.map((_, i) => parts.slice(0, i + 1).join("/"))
      .filter((dir) => !exists(this.locate(dir, false, false, "folder")));
  }

  private folderContents(name: string) {
    const root = this.locate(name, false, false, "folder");
    if (!exists(root)) throw notFound("Folder");
    const folders = [name];
    const files = new Map<string, string>();
    let bytes = 0;
    const visit = (dir: string) => {
      const current = this.locate(dir, false, false, "folder");
      for (const child of readdirSync(current)) {
        const ref = dir + "/" + child;
        const file = this.locate(ref, false, false, "entry");
        const stats = exists(file);
        if (!stats) throw new HttpError(409, "A folder changed while it was being read");
        if (folders.length + files.size >= 5_000) throw new HttpError(413, "This folder has too many items. Work with its smaller folders.");
        if (stats.isDirectory()) {
          folders.push(ref);
          visit(ref);
        } else {
          if ((bytes += stats.size) > 24 * 1024 * 1024) throw new HttpError(413, "This folder is too large. Work with its smaller folders.");
          const data = this.snapshot(ref);
          if (data === null) throw new HttpError(409, "A file changed while its folder was being read");
          files.set(ref, data);
        }
      }
    };
    visit(name);
    return { folders, files };
  }

  createFolder(name: string, actor: Actor = "me") {
    if (exists(this.locate(name, false, false, "folder"))) throw new HttpError(409, "A folder already exists at this path");
    const paths = [...this.missingParents(name), name];
    const changes = {
      before: {}, after: {}, folders: {
        before: Object.fromEntries(paths.map((dir) => [dir, false])),
        after: Object.fromEntries(paths.map((dir) => [dir, true])),
      },
    };
    this.apply(changes, actor, `Create folder ${name}`);
    return { folder: { path: name }, changes };
  }

  deleteFolder(name: string, actor: Actor = "me"): NoteChanges {
    const { folders, files } = this.folderContents(name);
    this.syncExternal();
    const changes = {
      before: Object.fromEntries(files), after: Object.fromEntries([...files.keys()].map((file) => [file, null])),
      folders: {
        before: Object.fromEntries(folders.map((dir) => [dir, true])),
        after: Object.fromEntries(folders.map((dir) => [dir, false])),
      },
    };
    this.apply(changes, actor, `Delete folder ${name}`);
    return changes;
  }

  relocate(from: string, to: string, copy = false, actor: Actor = "me") {
    const source = exists(this.locate(from, false, false, "entry"));
    if (!source) throw notFound("Note or folder");
    const folder = source.isDirectory();
    if (!folder) { this.locate(from); this.locate(to); }
    if (from === to && !copy) {
      const changes: NoteChanges = { before: {}, after: {} };
      return folder ? { folder: { path: to }, changes } : { note: this.read(to), changes };
    }
    if (folder && to.startsWith(from + "/")) throw badRequest("Choose a path outside the folder itself");
    if (exists(this.locate(to, false, false, "entry"))) throw new HttpError(409, "The new path is already in use");
    const contents = folder ? this.folderContents(from) : { folders: [], files: new Map([[from, this.snapshot(from)!]]) };
    this.syncExternal();
    const notes = this.notes();
    const resolve = linkResolver(notes.keys());
    const target = (name: string) => to + name.slice(from.length);
    const moved = new Map([...contents.files.keys()].map((name) => [name, target(name)]));
    const before = new Map<string, string | null>();
    const after = new Map<string, string | null>();
    for (const [name, data] of contents.files) {
      if (!copy) { before.set(name, data); after.set(name, null); }
      before.set(target(name), null);
      after.set(target(name), data);
    }
    for (const [name, { data }] of notes) {
      if (copy && !moved.has(name)) continue;
      const dest = moved.get(name) ?? name;
      const text = data.toString("utf8");
      if (!Buffer.from(text).equals(data)) continue;
      const rewritten = rewriteLinks(text, name, dest, moved, resolve);
      if (rewritten === text) continue;
      if (dest === name) before.set(name, data.toString("base64"));
      after.set(dest, Buffer.from(rewritten).toString("base64"));
    }
    const newDirs = [...this.missingParents(to), ...contents.folders.map(target)];
    const oldDirs = copy ? [] : contents.folders;
    const changes = { before: Object.fromEntries(before), after: Object.fromEntries(after), folders: {
      before: Object.fromEntries([...newDirs.map((dir) => [dir, false]), ...oldDirs.map((dir) => [dir, true])]),
      after: Object.fromEntries([...newDirs.map((dir) => [dir, true]), ...oldDirs.map((dir) => [dir, false])]),
    } };
    this.apply(changes, actor, `${copy ? "Copy" : "Move"} ${from} to ${to}`, copy ? undefined : { from, to });
    return folder ? { folder: { path: to }, changes } : { note: this.read(to), changes };
  }

  historyFor(name: string) {
    this.locate(name);
    this.syncExternal();
    return this.git.list(name);
  }

  restore(name: string, id: string): MemoryNote {
    this.locate(name);
    this.syncExternal();
    return this.write(name, this.git.read(name, id).toString("utf8")).note;
  }

  undo({ before, after, folders }: NoteChanges): void {
    this.syncExternal();
    this.verify(after, "This note has changed since the agent acted");
    this.apply({ before: after, after: before, ...(folders ? { folders: { before: folders.after, after: folders.before } } : {}) },
      "me", "Undo vault edit");
  }
}
