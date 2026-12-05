import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { Activity, MemoryVersion } from "@thirdeye/contract";
import { HttpError, notFound } from "../errors.js";

export interface NoteMove { from: string; to: string }

export class VaultHistory {
  private format: string | undefined;

  constructor(private readonly root: string, private readonly gitDir: string) {}

  private git(args: string[], input?: Buffer, acceptMissing = false): Buffer | undefined {
    const env = {
      ...process.env,
      GIT_CONFIG_GLOBAL: path.join(this.gitDir, "thirdeye-empty-config"),
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
      GIT_INDEX_FILE: undefined,
      GIT_COMMON_DIR: undefined,
      GIT_OBJECT_DIRECTORY: undefined,
      GIT_ALTERNATE_OBJECT_DIRECTORIES: undefined,
      GIT_CONFIG_COUNT: undefined,
      GIT_CONFIG_PARAMETERS: undefined,
    };
    const result = spawnSync("git", [
      "--literal-pathspecs", `--git-dir=${this.gitDir}`, `--work-tree=${this.root}`,
      "-c", "core.hooksPath=" + path.join(this.gitDir, "thirdeye-disabled-hooks"), "-c", "commit.gpgsign=false", ...args,
    ], { input, env, maxBuffer: 32 * 1024 * 1024, windowsHide: true });
    if (result.status === 0) return result.stdout;
    if (acceptMissing && (result.status === 1 || result.status === 128)) return undefined;
    throw new Error(`Vault history: ${result.error?.message ?? result.stderr.toString().trim()}`);
  }

  private init(): void {
    if (this.format) return;
    mkdirSync(path.dirname(this.gitDir), { recursive: true });
    this.git(["init", "--template=", "-q"]);
    this.format = this.git(["rev-parse", "--show-object-format"])!.toString().trim();
  }

  /** True when something changed. Stage explicit Markdown bytes. Git never traverses the vault or opens a vault symlink. */
  commit(files: Map<string, Buffer | null>, actor: Activity["actor"], message: string, options: { scan?: boolean; move?: NoteMove } = {}): boolean {
    this.init();
    let staged = new Map<string, string>();
    if (options.scan) {
      const records = this.git(["ls-files", "--stage", "-z"])!.toString().split("\0").filter(Boolean);
      staged = new Map(records.map((entry) => {
        const tab = entry.indexOf("\t");
        return [entry.slice(tab + 1), entry.slice(0, tab).split(" ")[1]!];
      }));
      for (const name of staged.keys()) if (!files.has(name)) files.set(name, null);
    }
    const format = this.format!;
    const index: Buffer[] = [];
    const zero = "0".repeat(format === "sha256" ? 64 : 40);
    for (const [name, data] of files) {
      if (data === null) {
        index.push(Buffer.from(`0 ${zero}\t${name}\0`));
        continue;
      }
      const hash = createHash(format).update(`blob ${data.length}\0`).update(data).digest("hex");
      if (staged.get(name) === hash) continue;
      this.git(["hash-object", "-w", "--stdin"], data);
      index.push(Buffer.from(`100644 ${hash}\t${name}\0`));
    }
    if (index.length) this.git(["update-index", "-z", "--index-info"], Buffer.concat(index));
    // Exit 1 means the index differs from HEAD, including before the first commit.
    if (!this.git(["diff", "--cached", "--quiet"], undefined, true)) {
      this.git(["-c", `user.name=${actor}`, "-c", "user.email=history@thirdeye.invalid", "commit", "-q", "-m", message,
        ...(options.move ? ["-m", JSON.stringify(options.move)] : [])]);
      return true;
    }
    return false;
  }

  private versions(name: string): { version: MemoryVersion; paths: string[] }[] {
    this.init();
    const versions: { version: MemoryVersion; paths: string[] }[] = [];
    let start: string | undefined;
    for (;;) {
      const log = this.git(["log", "--follow", "--format=%x1e%H%x00%aI%x00%an%x00%s%x00%b%x00",
        "--name-only", "-z", ...(start ? [start] : []), "--", name], undefined, true);
      let previous: NoteMove | undefined;
      for (const entry of (log?.toString().split("\x1e") ?? []).filter(Boolean)) {
        const [id, at, author, message, body, ...paths] = entry.split("\0");
        versions.push({ version: { id: id!, at: at!, author: author!, message: message! },
          paths: paths.map((p) => p.replace(/^\n/, "")).filter(Boolean) });
        if (message?.startsWith("Move ") && body) {
          const move = JSON.parse(body) as NoteMove;
          if (move.to === name || name.startsWith(move.to + "/")) {
            previous = { to: name, from: move.from + name.slice(move.to.length) };
            start = id + "^";
            break;
          }
        }
      }
      if (!previous) return versions;
      // A rename plus extensive link rewriting can defeat Git's similarity detection.
      name = previous.from;
    }
  }

  list(name: string): MemoryVersion[] {
    return this.versions(name).map(({ version }) => version);
  }

  read(name: string, id: string): Buffer {
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(id)) throw new HttpError(400, "Invalid history id");
    const revision = this.versions(name).find(({ version }) => version.id === id);
    if (!revision) throw notFound("Note version");
    for (const candidate of new Set([...revision.paths, name])) {
      const data = this.git(["show", `${id}:${candidate}`], undefined, true);
      if (data) return data;
    }
    throw notFound("Note content at that version");
  }
}
