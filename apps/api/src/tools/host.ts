import { lstatSync, mkdirSync, realpathSync } from "node:fs";
import path from "node:path";
import type { InstalledTool, ToolPermission } from "@thirdeye/contract/tools";
import { z } from "zod";
import { AiChats } from "../aichats/index.js";
import type { AppContext, Who } from "../context.js";
import { errorMessage, badRequest, HttpError, notFound } from "../errors.js";
import { validate } from "../http/util.js";
import { getSettings } from "../repo/settings.js";
import { FrameSigner, safeFile } from "./assets.js";
import { heartbeatResult, heartbeatStep, toolCall, type schemaShape } from "./calls.js";
import { ToolProcess } from "./process.js";
import { ToolRecords, type ToolRow } from "./records.js";

const skillPrefix = (id: string) => id.replaceAll("-", "_") + "_";
const eventBody = z.object({ event: z.string().regex(/^[a-zA-Z][\w:.-]{0,63}$/), data: z.json().optional() });
const RETRY_DELAYS = [1000, 3500, 9000];
const TOOL_LIMIT = 64;

interface Runtime {
  state: InstalledTool["state"];
  cleanups: (() => void)[];
  worker?: ToolProcess;
  retry?: NodeJS.Timeout;
  attempts: number;
  startedAt: number;
  heartbeat: boolean;
  modelBlocked: boolean;
  skills: Set<string>;
  heartbeatRegistered: boolean;
  settingsChangePending: boolean;
}

export class ToolHost {
  readonly records: ToolRecords;
  readonly signer = new FrameSigner();
  readonly root: string;
  private readonly runtime = new Map<string, Runtime>();
  private readonly revisions = new Map<string, number>();
  private readonly noticeAt = new Map<string, number>();
  private readonly locks = new Map<string, Promise<unknown>>();
  private serviceTick?: NodeJS.Timeout;
  private unsubscribe?: () => void;
  private checkingModels = false;
  private appStartedAt = Date.now();
  private stopping = false;
  updates = new Map<string, string>();

  readonly aiChats: AiChats;

  constructor(readonly ctx: AppContext, private readonly retryDelays = RETRY_DELAYS) {
    this.aiChats = new AiChats(ctx.db);
    this.records = new ToolRecords(ctx);
    this.root = path.resolve(ctx.config.dataDir);
  }

  dataDir(id: string) {
    const root = path.join(this.root, "tools-data");
    const dir = path.join(root, id);
    for (const folder of [root, dir]) {
      if (!lstatSync(folder, { throwIfNoEntry: false })) mkdirSync(folder, { mode: 0o700 });
      const stat = lstatSync(folder);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw badRequest("A tool's data folder must be a real folder.");
    }
    return realpathSync(dir);
  }

  revision(row: ToolRow) { return `${row.path}:${this.revisions.get(row.id) ?? 0}`; }

  info(row: ToolRow): InstalledTool {
    const running = this.runtime.get(row.id)?.state ?? (row.enabled ? "starting" : "off");
    return {
      id: row.id, manifest: this.records.manifest(row), enabled: Boolean(row.enabled), source: row.source,
      state: row.enabled && row.problem && running === "running" ? "problem" : running,
      problem: row.problem, needs_setup: Boolean(row.needs_setup), badge: row.badge, status_line: row.status_line,
      update: this.updates.get(row.id) ?? "", installed_at: row.installed_at,
    };
  }

  list() { return this.records.list().map((row) => this.info(row)); }

  async runExclusive<T>(id: string, action: () => Promise<T> | T): Promise<T> {
    const previous = this.locks.get(id);
    const current = (previous ? previous.catch(() => {}) : Promise.resolve()).then(action);
    this.locks.set(id, current);
    try { return await current; }
    finally { if (this.locks.get(id) === current) this.locks.delete(id); }
  }

  start() {
    this.appStartedAt = Date.now();
    this.unsubscribe = this.ctx.live.subscribe((event) => {
      if (event.type === "changed" && (event.what === "agents" || event.what === "settings")) {
        void this.refreshModels();
      }
    });
    for (const row of this.records.list().slice(0, TOOL_LIMIT)) if (row.enabled) this.launch(row.id);
    this.serviceTick = setInterval(() => {
      for (const [id, run] of this.runtime) {
        if (run.heartbeat && !run.heartbeatRegistered) this.registerHeartbeat(id, run);
        if (run.state === "starting" && !run.modelBlocked && !run.worker && !run.retry) this.tryLaunch(id, run);
      }
      void this.refreshModels();
    }, 2500);
    this.serviceTick.unref();
  }

  async stop() {
    this.stopping = true;
    clearInterval(this.serviceTick);
    this.unsubscribe?.();
    await Promise.all([...this.runtime.keys()].map((id) => this.turnOff(id)));
  }

  setState<K extends "problem" | "badge" | "status_line" | "needs_setup">(id: string, key: K, value: ToolRow[K]) {
    const row = this.records.get(id);
    if (row[key] === value) return;
    this.ctx.db.prepare(`UPDATE tools SET ${key} = ? WHERE id = ?`).run(value, id);
    this.ctx.live.changed("tools");
  }

  setSettings(id: string, input: Record<string, unknown>) {
    const { values, changed } = this.records.setSettings(this.records.get(id), input);
    if (!changed) return values;
    this.ctx.live.changed("tools");
    const run = this.runtime.get(id);
    if (!run?.worker || run.settingsChangePending) return values;
    run.settingsChangePending = true;
    setImmediate(() => {
      run.settingsChangePending = false;
      if (this.runtime.get(id) !== run) return;
      void run.worker?.call("settingsChanged", null, { timeout: 35_000 }).catch(() => {});
    });
    return values;
  }

  async setEnabled(id: string, enabled: boolean) {
    return this.runExclusive(id, async () => {
      const row = this.records.get(id);
      if (!enabled) {
        this.ctx.db.prepare("UPDATE tools SET enabled = 0, problem = '', badge = 0, status_line = '' WHERE id = ?").run(id);
        await this.turnOff(id);
      } else if (!row.enabled || this.runtime.get(id)?.state === "problem") {
        await this.turnOff(id);
        this.ctx.db.prepare("UPDATE tools SET enabled = 1 WHERE id = ?").run(id);
        this.launch(id);
      }
      this.ctx.live.changed("tools");
      return this.info(this.records.get(id));
    });
  }

  launch(id: string) {
    if (this.runtime.has(id) || this.stopping) return;
    const run: Runtime = { state: "starting", cleanups: [], attempts: 0, startedAt: 0,
      heartbeat: false, modelBlocked: false, heartbeatRegistered: false, settingsChangePending: false, skills: new Set() };
    this.runtime.set(id, run);
    this.tryLaunch(id, run);
  }

  private tryLaunch(id: string, run: Runtime) {
    const row = this.records.find(id);
    if (!row?.enabled || this.stopping || this.runtime.get(id) !== run) return;
    const manifest = this.records.manifest(row);
    run.modelBlocked = manifest.needs?.some((role) => !this.ctx.agents?.resolve(role)) ?? false;
    if (run.modelBlocked) {
      this.setState(id, "problem", "");
      void this.refreshModels();
      return;
    }
    this.setState(id, "problem", "");
    if (!manifest.server) {
      run.state = "running";
      this.ctx.live.changed("tools");
      return;
    }
    const entry = safeFile(row.path, manifest.server);
    if (!entry) {
      run.state = "problem";
      this.setState(id, "problem", "The tool's server file is missing. Add it again or check for an update.");
      return;
    }
    run.startedAt = Date.now();
    try {
      const worker = new ToolProcess(manifest, realpathSync(row.path), entry, this.dataDir(id),
        (method, params, signal, authority) => toolCall(this, this.ctx, this.records.get(id), method, params, signal, true, authority),
        (method, input) => this.report(id, method, input),
        (reason, words) => {
          if (words) this.ctx.logger.warn(`Tool ${id}: ${words}`);
          this.onCrash(id, run, reason);
        });
      run.worker = worker;
      void worker.call("start", null, { timeout: 35_000 }).then(() => {
        if (run.worker !== worker || this.runtime.get(id) !== run) return;
        run.state = "running";
        this.ctx.live.changed("tools");
      }, (error: unknown) => {
        if (run.worker !== worker || this.runtime.get(id) !== run) return;
        this.ctx.logger.warn(`Tool ${id} didn't start: ${errorMessage(error)}`);
        void worker.stop().finally(() => this.onCrash(id, run, "The tool could not start. Check its files or try again."));
      });
    } catch {
      this.onCrash(id, run, "The tool could not start. Check its files or try again.");
    }
  }

  private async refreshModels() {
    const agents = this.ctx.agents;
    if (!agents || this.stopping || this.checkingModels || ![...this.runtime.values()].some((run) => run.modelBlocked)) return;
    this.checkingModels = true;
    try {
      const state = await agents.state();
      if (this.stopping) return;
      const checking = state.connections.some((account) => account.enabled && account.status === "checking");
      // The first scan can discover local logins before it creates any account rows.
      const discovering = !state.connections.some((account) => account.enabled) && Date.now() - this.appStartedAt < 45_000;
      for (const [id, run] of this.runtime) {
        if (!run.modelBlocked) continue;
        const row = this.records.find(id);
        if (!row?.enabled) continue;
        const missing = this.records.manifest(row).needs?.filter((role) => !agents.resolve(role)) ?? [];
        if (!missing.length) {
          run.state = "starting";
          this.tryLaunch(id, run);
        } else if (checking || discovering) {
          run.state = "starting";
          this.setState(id, "problem", "");
        } else {
          run.state = "problem";
          this.setState(id, "problem", `Connect an AI account for ${missing.join(", ")} in Settings.`);
        }
      }
    } catch {
      // Wait for the next account update if the account service is still starting.
    } finally {
      this.checkingModels = false;
    }
  }

  private cleanup(run: Runtime) {
    for (const remove of run.cleanups.splice(0)) remove();
    run.skills.clear();
    run.heartbeat = false;
    run.heartbeatRegistered = false;
  }

  async turnOff(id: string) {
    this.revisions.set(id, (this.revisions.get(id) ?? 0) + 1);
    const run = this.runtime.get(id);
    if (!run) return;
    this.runtime.delete(id);
    clearTimeout(run.retry);
    this.cleanup(run);
    if (id === "focus") this.ctx.notices?.hold?.(0);
    await run.worker?.stop();
  }

  private onCrash(id: string, run: Runtime, reason: string) {
    if (this.runtime.get(id) !== run) return;
    this.cleanup(run);
    if (id === "focus") this.ctx.notices?.hold?.(0);
    run.worker = undefined;
    if (Date.now() - run.startedAt > 120_000) run.attempts = 0;
    const wait = this.retryDelays[run.attempts++];
    run.state = wait === undefined ? "problem" : "starting";
    this.setState(id, "problem", reason);
    this.ctx.live.changed("tools");
    if (wait === undefined) return;
    run.retry = setTimeout(() => {
      run.retry = undefined;
      this.tryLaunch(id, run);
    }, wait);
    run.retry.unref();
  }

  private report(id: string, method: string, input: unknown) {
    if (method === "log") {
      this.ctx.logger.info(`Tool ${id}: ${String(input && typeof input === "object" && "message" in input ? input.message : input).replace(/\s+/g, " ").slice(0, 300)}`);
      return;
    }
    const event = eventBody.safeParse(input);
    if (!event.success || Buffer.byteLength(JSON.stringify(event.data)) > 48_000) return;
    this.ctx.live.emit({ type: "tool", tool_id: id, event: event.data.event, data: event.data.data ?? null });
  }

  throttleNotice(id: string) {
    const now = Date.now();
    if ((this.noticeAt.get(id) ?? 0) > now - 5000) throw new HttpError(429, "Wait a moment before sending another notice.");
    this.noticeAt.set(id, now);
  }

  waitUntilReady(id: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const unsubscribe = this.ctx.live.subscribe(() => check());
      const timeout = setTimeout(() => finish(new Error("The tool took too long to start.")), 40_000);
      const finish = (error?: Error) => {
        unsubscribe();
        clearTimeout(timeout);
        if (error) reject(error);
        else resolve();
      };
      const check = () => {
        const run = this.runtime.get(id);
        if (run?.state === "running") finish();
        else if (!run || run.state === "problem") finish(new Error("The tool could not start."));
      };
      check();
    });
  }

  process(id: string) {
    const run = this.runtime.get(id);
    if (!run?.worker || run.state !== "running") throw new HttpError(409, "The tool's background work is unavailable. Try again when it is running.");
    return run.worker;
  }

  async command(id: string, commandId: string, signal: AbortSignal) {
    const row = this.records.get(id);
    const manifest = this.records.manifest(row);
    if (!row.enabled) throw new HttpError(409, "Switch on this tool first.");
    if (!manifest.commands?.some((command) => command.id === commandId)) throw notFound("Command");
    if (manifest.server) await this.process(id).call("command", commandId, { signal });
    this.ctx.live.emit({ type: "go", href: `/tool/${id}?command=${encodeURIComponent(commandId)}` });
  }

  addSkill(id: string, short: string, definition: z.output<typeof schemaShape>) {
    const run = this.runtime.get(id);
    if (!run?.worker) throw badRequest("This tool is no longer running.");
    if (run.cleanups.length >= 32) throw badRequest("This tool has too many skills.");
    const name = skillPrefix(id) + short;
    if (this.ctx.skills.list().some((skill) => skill.name === name)) throw badRequest(`The skill ${name} is already in use.`);
    const structure = definition.input.type === "object" ? definition.input : {
      type: "object", properties: definition.input, additionalProperties: false,
    };
    const schema = z.fromJSONSchema(structure as Parameters<typeof z.fromJSONSchema>[0]);
    if (!(schema instanceof z.ZodObject)) throw badRequest("Describe the tool skill's inputs as an object.");
    run.cleanups.push(this.ctx.skills.add([{
      name, about: definition.about, input: schema.shape, writes: definition.writes, risky: definition.risky || definition.writes,
      run: (input, who) => this.process(id).call("skill", { name: short, input: validate(schema, input) }, { signal: who.signal, authority: { policy: who.policy, readOnly: who.readOnly } }),
    }]));
    run.skills.add(short);
    return true;
  }

  callSkill(id: string, short: string, input: Record<string, unknown>, who: Who, permissions: ToolPermission[]) {
    const row = this.records.get(id);
    const manifest = this.records.manifest(row);
    const name = skillPrefix(id) + short;
    const skill = this.ctx.skills.list().find((item) => item.name === name);
    if (!skill || !row.enabled || !this.runtime.get(id)?.skills.has(short)) throw notFound("Tool skill");
    const builtin = row.source === "builtin" || (row.source === "store" && !row.repo);
    const mailSearch = builtin && id === "mail" && short === "search" && permissions.includes("mail:read");
    if (skill.risky || (!mailSearch && manifest.permissions.some((required) => !permissions.includes(required)))) {
      throw new HttpError(403, "This tool does not have permission to call that skill.");
    }
    return skill.run(input, who);
  }

  addHeartbeat(id: string) {
    const run = this.runtime.get(id);
    if (!run?.worker) throw badRequest("This tool is no longer running.");
    if (!this.records.manifest(this.records.get(id)).heartbeat) throw badRequest("Describe the heartbeat part in tool.json first.");
    if (run.heartbeat) throw badRequest("This tool already has a heartbeat part.");
    run.heartbeat = true;
    this.registerHeartbeat(id, run);
    return true;
  }

  private registerHeartbeat(id: string, run: Runtime) {
    const service = this.ctx.heartbeat;
    const row = this.records.find(id);
    if (!service || !row?.enabled) return;
    const manifest = this.records.manifest(row);
    if (!manifest.heartbeat) return;
    run.cleanups.push(service.register({
      id: `tool:${id}`, label: manifest.name, detail: manifest.heartbeat.label, icon: manifest.icon,
      run: async (beat) => validate(heartbeatResult, await this.process(id).call("heartbeat", {
        id: beat.id, since: beat.since.toISOString(),
      }, { signal: beat.signal, timeout: 6 * 60_000,
        authority: { readOnly: getSettings(this.ctx.db)["auto.heartbeat"] === false }, step: (value) => {
          const step = heartbeatStep.safeParse(value);
          if (step.success) beat.step(step.data.kind, step.data.title, step.data.detail);
        } })),
    }));
    run.heartbeatRegistered = true;
  }
}
