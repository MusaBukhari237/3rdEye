import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants, existsSync, lstatSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { Job } from "@thirdeye/contract/agents";
import type { StoreTool } from "@thirdeye/contract/tools";
import { badRequest, HttpError, notFound } from "../errors.js";
import { ancestors, inside, safeFile } from "./assets.js";
import type { ToolHost } from "./host.js";
import type { ToolRow } from "./records.js";
import { checkPackage, describe, ToolSources, treeFiles, type PackageInfo, type SourceInput } from "./sources.js";

const FILES_TO_KEEP = "kept-data.json";
interface StoredValue { key: string; value: string; secret: number }
interface KeptData { settings: string; rows: StoredValue[]; needs_setup?: number }
const execute = promisify(execFile);

async function copyTree(source: string, target: string) {
  for (const file of treeFiles(source).files) {
    const verified = safeFile(source, file.relative);
    if (!verified) throw badRequest("A file changed while the tool was being added. Try again.");
    const to = path.join(target, file.relative);
    await mkdir(path.dirname(to), { recursive: true, mode: 0o700 });
    await copyFile(verified, to, constants.COPYFILE_EXCL);
  }
}

function buildCli() {
  try { return fileURLToPath(import.meta.resolve("@thirdeye/tool-sdk/cli")); }
  catch {
    return ancestors(import.meta.dirname).map((root) => path.join(root, "packages", "tool-sdk", "cli.mjs")).find(existsSync);
  }
}

async function build(source: string, signal?: AbortSignal) {
  const cli = buildCli();
  if (!cli) throw badRequest("This copy of 3rdEye cannot build tools. Add a tool with a finished dist folder.");
  const env: NodeJS.ProcessEnv = { SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR };
  try {
    await execute(process.execPath, [cli, "build", source, "--isolated"], {
      env, timeout: 45_000, maxBuffer: 96_000, windowsHide: true, signal,
    });
  } catch {
    throw badRequest("This tool could not be built. Check that it builds with the 3rdEye SDK or add a finished dist folder.");
  }
}

function pickSource(row: ToolRow): SourceInput {
  if (row.source === "builtin" || row.source === "made" || row.source === "store") return { source: row.source, id: row.id };
  if (row.source === "repo") return { source: row.source, repo: row.repo };
  return { source: row.source, path: row.repo };
}

export class ToolInstall {
  readonly sources: ToolSources;
  private readonly copies: string;
  private readonly retained: string;
  private readonly jobs = new Map<string, Job>();

  constructor(private readonly host: ToolHost) {
    this.sources = new ToolSources(host.root);
    this.copies = path.join(host.root, "tools-installed");
    this.retained = path.join(host.root, "tools-retained");
  }

  private emit(job: Job) { this.host.ctx.live.emit({ type: "job", job: { ...job, lines: [...job.lines] } }); }

  job(id: string) {
    const job = this.jobs.get(id);
    if (!job) throw notFound("Tool job");
    return job;
  }

  private work(title: string, action: (job: Job) => Promise<string>) {
    if ([...this.jobs.values()].filter((job) => job.status === "running").length >= 6) {
      throw new HttpError(429, "3rdEye is already adding tools. Try again in a moment.");
    }
    for (const [id, job] of this.jobs) {
      if (this.jobs.size < 60) break;
      if (job.status !== "running") this.jobs.delete(id);
    }
    const job: Job = { id: `tool-${randomUUID()}`, kind: "tool", title, status: "running", lines: [], url: "", code: "", asks: "", error: "", ref: "" };
    this.jobs.set(job.id, job);
    this.emit(job);
    void action(job).then((ref) => { job.status = "done"; job.ref = ref; }, (error: unknown) => {
      job.status = "failed";
      job.error = error instanceof HttpError ? error.message : "The tool could not be added. Check its files or link and try again.";
    }).finally(() => this.emit(job));
    return { ...job };
  }

  private note(job: Job | undefined, message: string) {
    if (!job) return;
    job.lines.push(message);
    this.emit(job);
  }

  install(input: SourceInput, fingerprint: string) {
    return this.work("Adding tool", async (job) => {
      this.note(job, "Checking the tool files");
      return this.installNow(input, fingerprint, job);
    });
  }

  async installNow(input: SourceInput, fingerprint?: string, job?: Job, signal?: AbortSignal) {
    return this.sources.withPackage(input, async (info) => {
      const { id } = info.manifest;
      if (fingerprint && fingerprint !== info.fingerprint) throw badRequest("The tool changed since you checked it. Review it again before adding it.");
      return this.host.runExclusive(id, async () => {
        if (this.host.records.find(id)) throw new HttpError(409, "This tool is already added.");
        if (this.host.records.list().length >= 64) throw badRequest("Remove a tool before adding another one.");
        const root = await this.stage(info, job, signal);
        const kept = await this.readKept(id);
        const { db, live } = this.host.ctx;
        try {
          db.transaction(() => {
            db.prepare(`INSERT INTO tools (id, manifest, enabled, source, repo, ref, path, needs_setup, settings, installed_at)
              VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`).run(id, JSON.stringify(info.manifest),
              input.source, input.source === "folder" ? path.resolve(input.path) : info.repo, info.ref, root,
              (kept?.needs_setup ?? Number(!!info.manifest.setup)), kept?.settings ?? "{}", new Date().toISOString());
            if (kept) this.restoreValues(id, kept.rows);
          })();
        } catch (error) {
          await this.removeCopy(root);
          throw error;
        }
        this.host.launch(id);
        live.changed("tools");
        return id;
      });
    }, signal);
  }

  private async stage(info: PackageInfo, job?: Job, signal?: AbortSignal) {
    await mkdir(this.copies, { recursive: true, mode: 0o700 });
    if (lstatSync(this.copies).isSymbolicLink()) throw badRequest("The tools folder must be a real folder.");
    const stage = await mkdtemp(path.join(this.copies, "staging-"));
    const finish = path.join(this.copies, `${info.manifest.id}-${randomUUID()}`);
    try {
      await copyTree(info.root, stage);
      if (describe(stage, info.repo, info.ref, info.manifest.id).fingerprint !== info.fingerprint) throw badRequest("The files changed. Check the tool again.");
      signal?.throwIfAborted();
      if (info.build) {
        this.note(job, "Building the tool");
        await build(stage, signal);
      }
      const dist = info.build ? path.join(stage, "dist") : stage;
      const candidate = checkPackage(dist, info.manifest.id);
      if (JSON.stringify(candidate) !== JSON.stringify(info.manifest)) throw badRequest("The build changed tool.json. Check the finished tool before adding it.");
      treeFiles(dist);
      await rename(dist, finish);
      return finish;
    } finally {
      await this.removeCopy(stage);
    }
  }

  update(id: string) {
    this.host.records.get(id);
    return this.work("Updating tool", async (job) => this.host.runExclusive(id, async () => {
      const row = this.host.records.get(id);
      await this.sources.withPackage(pickSource(row), async (info) => {
        await this.replace(row, info, job);
      });
      return id;
    }));
  }

  async refreshBuiltins() {
    for (const initial of this.host.records.list()) {
      if (initial.source !== "builtin" && !(initial.source === "store" && !initial.repo)) continue;
      const id = initial.id;
      await this.host.runExclusive(id, async () => {
        const row = this.host.records.find(id);
        if (!row || row.path !== initial.path) return;
        await this.sources.withPackage({ source: "builtin", id }, async (info) => {
          const current = describe(row.path, info.repo, info.ref, id);
          if (current.fingerprint === info.fingerprint) return;
          const installedAt = Date.parse(row.installed_at);
          const newest = Math.max(...treeFiles(info.root).files.map(({ source }) => lstatSync(source).mtimeMs));
          if (!versionAfter(info.manifest.version, current.manifest.version) && newest <= installedAt) return;
          await this.replace(row, info);
        });
      }).catch(() => this.host.ctx.logger.warn("Could not refresh built-in tool " + id));
    }
  }

  private async replace(row: ToolRow, info: PackageInfo, job?: Job) {
    const { id } = row;
    const before = this.host.records.manifest(row);
    if (info.manifest.id !== id) throw badRequest("This link now points to a different tool.");
    if (info.manifest.permissions.some((permission) => !before.permissions.includes(permission)) || (!before.server && info.manifest.server)) {
      throw badRequest("This update asks for more access. Review the new tool before adding it.");
    }
    const root = await this.stage(info, job);
    const { db, live } = this.host.ctx;
    const backup = this.values(id);
    await this.host.turnOff(id);
    db.prepare("UPDATE tools SET path = ?, manifest = ?, ref = ?, problem = '', needs_setup = ? WHERE id = ?")
      .run(root, JSON.stringify(info.manifest), info.ref, Number(row.needs_setup || (!!info.manifest.setup && !before.setup)), id);
    this.host.launch(id);
    live.changed("tools");
    try {
      if (row.enabled && !info.manifest.needs?.some((role) => !this.host.ctx.agents?.resolve(role))) await this.host.waitUntilReady(id);
    } catch {
      await this.host.turnOff(id);
      db.transaction(() => {
        db.prepare("UPDATE tools SET path = ?, manifest = ?, ref = ?, problem = ?, settings = ?, needs_setup = ?, badge = ?, status_line = ? WHERE id = ?")
          .run(row.path, row.manifest, row.ref, row.problem, row.settings, row.needs_setup, row.badge, row.status_line, id);
        db.prepare("DELETE FROM tool_data WHERE tool_id = ?").run(id);
        this.restoreValues(id, backup);
      })();
      this.host.launch(id);
      live.changed("tools");
      await this.removeCopy(root);
      throw badRequest("The update did not start. The previous version is back.");
    }
    this.host.updates.delete(id);
    await this.removeCopy(row.path);
  }

  private values(id: string) {
    return this.host.ctx.db.prepare("SELECT key, value, secret FROM tool_data WHERE tool_id = ?").all(id) as StoredValue[];
  }

  private restoreValues(id: string, rows: StoredValue[]) {
    const insert = this.host.ctx.db.prepare("INSERT INTO tool_data (tool_id, key, value, secret) VALUES (?, ?, ?, ?)");
    for (const row of rows) insert.run(id, row.key, row.value, row.secret);
  }

  private async readKept(id: string) {
    const file = safeFile(path.join(this.retained, id), FILES_TO_KEEP);
    return file ? JSON.parse(await readFile(file, "utf8")) as KeptData : undefined;
  }

  private async removeCopy(root: string) {
    if (path.dirname(root) === this.copies && inside(this.copies, root)) await rm(root, { recursive: true, force: true }).catch(() => {});
  }

  async remove(id: string, deleteData: boolean) {
    await this.host.runExclusive(id, async () => {
      const row = this.host.records.get(id);
      await this.host.turnOff(id);
      const folder = path.join(this.retained, id);
      if (deleteData) {
        const data = this.host.dataDir(id);
        const parent = path.dirname(data);
        if (path.basename(data) !== id || !inside(parent, data)) throw badRequest("Could not find the tool's private data folder.");
        await rm(data, { recursive: true, force: true });
        await rm(folder, { recursive: true, force: true });
      } else {
        await mkdir(folder, { recursive: true, mode: 0o700 });
        const temp = path.join(folder, randomUUID());
        await writeFile(temp, JSON.stringify({ rows: this.values(id), settings: row.settings, needs_setup: row.needs_setup }), { mode: 0o600, flag: "wx" });
        await rename(temp, path.join(folder, FILES_TO_KEEP));
      }
      this.host.ctx.db.prepare("DELETE FROM tools WHERE id = ?").run(id);
      await this.removeCopy(row.path);
      this.host.ctx.live.changed("tools");
    });
  }

  async catalog(): Promise<StoreTool[]> {
    const installed = new Map(this.host.records.list().map((row) => [row.id, this.host.records.manifest(row)]));
    return (await this.sources.list()).map((item) => {
      const current = installed.get(item.id);
      if (current && versionAfter(item.manifest.version, current.version)) this.host.updates.set(item.id, item.manifest.version);
      else this.host.updates.delete(item.id);
      return { ...item, installed: !!current };
    });
  }
}

function versionAfter(a: string, b: string) {
  const numeric = (value: string) => value.split(/[.+-]/).slice(0, 3).map(Number);
  const aParts = numeric(a), bParts = numeric(b);
  for (let i = 0; i < 3; i++) {
    if (aParts[i] !== bParts[i]) return (aParts[i] ?? 0) > (bParts[i] ?? 0);
  }
  const pre = (value: string) => value.split("+")[0]?.split("-").slice(1).join("-") ?? "";
  return pre(a) !== pre(b) && (!pre(a) || (!!pre(b) && pre(a).localeCompare(pre(b), "en", { numeric: true }) > 0));
}
