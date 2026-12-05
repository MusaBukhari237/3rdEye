import { existsSync, mkdirSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { ulid } from "ulid";
import { MODEL_ROLES, type AgentsState, type Connection, type ConnectionKind, type Features, type Model, type ModelRole, type RoleModel } from "@thirdeye/contract/agents";
import type { FileRef } from "@thirdeye/contract/chat";
import { z } from "zod";
import { AgentError, type AgentReply, type AgentRun, type AgentsService, type AppContext } from "../context.js";
import { badRequest, HttpError, notFound } from "../errors.js";
import { getSettings, saveSettings } from "../repo/settings.js";
import { apiBaseUrl, catalog, isKeyKind, type KeyAccount } from "../builtin/providers.js";
import { promptBuiltin } from "../builtin/runtime.js";
import { AcpPool } from "./acp.js";
import { cliModels, httpSkills, promptAcp, sessionParams, type SessionInfo } from "./acp-turn.js";
import { agentError, SignInError, UsageLimitError } from "./errors.js";
import { Jobs } from "./jobs.js";
import { findJson } from "./json.js";
import { Media } from "./media.js";
import { commandOutput, ownedPath, type Command } from "./process.js";
import { adapter, cli, cliEnv, installAdapter, isCli, native, types, type CliKind } from "./programs.js";
import { effortFor, rank, suitable } from "./ranking.js";
import { standingText, turnParts, type Turn } from "./turn.js";

type Row = { id: string; kind: ConnectionKind; label: string; enabled: number; home: string; base_url: string; credential: string | null };
type Patch = { label?: string; enabled?: boolean; key?: string; base_url?: string };
type Check = Pick<Connection, "status" | "detail" | "account"> & { models: Model[] };
const checking: Check = { status: "checking", detail: "", account: "", models: [] };
const info = (kind: ConnectionKind) => types.find((item) => item.kind === kind)!;
const keyBinding = (id: string) => "connection:" + id;
const canAnswerOnly = (kind: ConnectionKind) => !isCli(kind) || kind === "claude" || kind === "codex" || kind === "opencode";

/** The model can only fill in what it knows about. Some schemas can't be written down; those explain themselves in the instructions. */
function shapeOf(schema: z.ZodType): string {
  try {
    const { $schema: _version, ...shape } = z.toJSONSchema(schema, { unrepresentable: "any", io: "input" });
    const text = JSON.stringify(shape);
    return text.length > 2 && text.length < 24_000 ? "It must match this JSON Schema:\n" + text : "";
  } catch {
    return "";
  }
}

export class Agents implements AgentsService {
  readonly jobs: Jobs;
  private readonly root: string;
  private readonly homeRoot: string;
  private readonly pool = new AcpPool();
  private readonly checks = new Map<string, Check>();
  private readonly limits = new Map<string, Date>();
  private readonly needsSignIn = new Set<string>();
  private readonly programs = new Map<CliKind, { installed: boolean; version: string }>();
  private readonly closed = new AbortController();
  private readonly active = new Set<Promise<AgentReply>>();
  private readonly media: Media;
  private hearing = 0;
  private refreshTask?: Promise<void>;
  private refreshAgain = false;
  private timer?: NodeJS.Timeout;

  constructor(private readonly ctx: AppContext, private readonly detectPrograms = true) {
    this.root = path.resolve(ctx.config.dataDir, "agents");
    this.homeRoot = path.join(this.root, "homes");
    this.jobs = new Jobs(ctx.live);
    this.media = new Media(ctx, this.root);
  }

  start() {
    this.migrateAccounts();
    for (const row of this.rows()) {
      const saved = getSettings(this.ctx.db)["agents.retry." + row.id];
      if (typeof saved === "string" && Date.parse(saved) > Date.now()) this.limits.set(row.id, new Date(saved));
    }
    this.refresh();
    this.timer = setInterval(() => this.refresh(), 120_000);
    this.timer.unref();
  }

  async stop() {
    clearInterval(this.timer);
    this.closed.abort();
    await Promise.allSettled([this.jobs.stop(), this.pool.stop(), this.refreshTask, ...this.active]);
  }

  refresh(checkSignIn = false) {
    if (this.closed.signal.aborted) return;
    if (checkSignIn) this.needsSignIn.clear();
    if (this.refreshTask) { this.refreshAgain = true; return; }
    this.refreshTask = this.checkAll().catch(() => {}).finally(() => {
      this.refreshTask = undefined;
      if (this.refreshAgain) { this.refreshAgain = false; this.refresh(); }
    });
  }

  private rows(): Row[] {
    return this.ctx.db.prepare("SELECT * FROM connections ORDER BY created_at, id").all() as Row[];
  }

  private row(id: string): Row {
    const row = this.ctx.db.prepare("SELECT * FROM connections WHERE id = ?").get(id) as Row | undefined;
    if (!row) throw notFound("Account");
    return row;
  }

  private connection(row: Row): Connection {
    const { status, detail, account, models } = this.checks.get(row.id) ?? checking;
    const retry = this.retryAt(row.id);
    return { id: row.id, kind: row.kind, label: row.label, enabled: !!row.enabled, status,
      detail: retry ? "This account is resting until " + this.clock(retry) + "." : detail,
      account, base_url: row.base_url, models: models.length, ...(retry ? { retry_at: retry.toISOString() } : {}) };
  }

  private models(rows = this.rows()): Model[] {
    return rows.filter((row) => row.enabled).flatMap((row) => {
      const check = this.checks.get(row.id);
      return check?.status === "ready" ? check.models : [];
    });
  }

  async state(): Promise<AgentsState> {
    const rows = this.rows();
    const settings = getSettings(this.ctx.db);
    const starred = new Set(Array.isArray(settings["models.starred"]) ? settings["models.starred"] as string[] : []);
    const models = this.models(rows).map((model) => ({ ...model, starred: starred.has(model.id) }));
    const roles = this.roles(models);
    return { types: types.map((item) => ({
      ...item, ...(isCli(item.kind) ? this.programs.get(item.kind) ?? { installed: false, version: "" } : { installed: false, version: "" }),
      multiple: true,
    })), connections: rows.map((row) => this.connection(row)), models, roles, features: this.featuresFrom(roles) };
  }

  features(): Features { return this.featuresFrom(this.roles()); }

  private featuresFrom(roles: Record<ModelRole, RoleModel>): Features {
    return { chat: !!roles.chat.model, vision: !!roles.vision.model, voice: !!roles.voice.model, video: !!roles.video.model, image: !!roles.image.model };
  }

  private retryAt(id: string) {
    const until = this.limits.get(id);
    return until && until.getTime() > Date.now() ? until : undefined;
  }

  private clock(date: Date) {
    const local = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true,
      timeZone: getSettings(this.ctx.db).timezone });
    return local.format(date).replace(/:00(?=\s)/, "");
  }

  private recordProblem(id: string, error: AgentError) {
    if (error instanceof SignInError) {
      this.needsSignIn.add(id);
      this.checks.set(id, { ...checking, status: "signed_out", detail: error.message });
      this.ctx.live.changed("agents");
    }
    this.recordLimit(id, error);
  }

  private recordLimit(id: string, error: AgentError) {
    const time = error.retryAt;
    if (!time || time.getTime() <= Date.now() || time.getTime() === this.limits.get(id)?.getTime()) return;
    this.limits.set(id, time);
    saveSettings(this.ctx.db, { ["agents.retry." + id]: time.toISOString() });
    this.ctx.live.changed("agents");
  }

  private roles(models = this.models()): Record<ModelRole, RoleModel> {
    models = models.filter((model) => !this.retryAt(model.connection_id));
    const settings = getSettings(this.ctx.db);
    const output = {} as Record<ModelRole, RoleModel>;
    for (const role of MODEL_ROLES) {
      const choice = settings["models." + role] as string | undefined ?? "";
      const effort = settings["effort." + role] as string | undefined;
      const chat = models.find((model) => model.id === output.chat?.model);
      const candidates = role === "fallback" ? models.filter((model) => model.connection_id !== chat?.connection_id) : models;
      const picked = candidates.find((model) => model.id === choice && suitable(role, model));
      // The small box goes along with Chat unless it has its own.
      const best = (role === "vision" && chat?.caps.image) || (role === "page" && chat) ? chat : rank(role, candidates)[0];
      const model = choice === "off" ? undefined : picked ?? best;
      output[role] = { choice, effort: model ? effortFor(model, effort, role) : effort ?? "", model: model?.id ?? null,
        why: choice === "off" ? "Turned off" : picked ? "Your choice" : choice && best ? "Your choice is unavailable. Using this one." :
          best ? "Best one connected" : role === "voice" ? "Connect a model that can hear recordings" :
        role === "video" ? "Connect a model that can watch videos" : role === "image" ? "Connect an account that can make pictures" : "No suitable account is connected" };
    }
    return output;
  }

  resolve(role: ModelRole) {
    const { model, effort } = this.roles()[role];
    return model ? { model, effort } : null;
  }

  setRole(role: ModelRole, choice: string, effort?: string) {
    const settings: Record<string, string> = { ["models." + role]: choice };
    if (effort !== undefined) settings["effort." + role] = effort;
    saveSettings(this.ctx.db, settings);
    this.ctx.live.changed("settings");
    this.ctx.live.changed("agents");
    return this.state();
  }

  star(id: string, value: boolean) {
    const saved = getSettings(this.ctx.db)["models.starred"];
    const stars = new Set<string>(Array.isArray(saved) ? saved : []);
    if (value) stars.add(id); else stars.delete(id);
    if (stars.size > 200) throw badRequest("You can star up to 200 models.");
    saveSettings(this.ctx.db, { "models.starred": [...stars] });
    this.ctx.live.changed("agents");
    this.ctx.live.changed("settings");
  }

  add(kind: ConnectionKind, data: Patch): Connection {
    if (this.rows().length >= 48) throw badRequest("You can connect up to 48 accounts.");
    const row = this.insert(kind, data);
    this.refresh();
    this.ctx.live.changed("agents");
    return this.connection(row);
  }

  private insert(kind: ConnectionKind, data: Patch, idOverride?: string): Row {
    const account = info(kind);
    let id = idOverride ?? kind;
    if (this.rows().some((row) => row.id === id)) id = kind + "-" + ulid().toLowerCase();
    const separate = account.style === "cli" && id !== kind;
    const row = { id, kind, label: data.label || (separate ? account.name + " " + (this.rows().filter((item) => item.kind === kind).length + 1) : account.name),
      home: separate ? id : "", enabled: 1, base_url: "", credential: null };
    return this.write(row, data, true);
  }

  patch(id: string, data: Patch): Connection {
    const row = this.write(this.row(id), data);
    if (data.key !== undefined || data.base_url !== undefined || data.enabled !== undefined) {
      void this.pool.drop(id);
      this.checks.delete(id);
      if (data.key !== undefined || data.base_url !== undefined) {
        this.limits.delete(id);
        saveSettings(this.ctx.db, { ["agents.retry." + id]: null });
      }
      this.refresh();
    }
    this.ctx.live.changed("agents");
    return this.connection(row);
  }

  private write(row: Row, data: Patch, isNew = false): Row {
    const { style } = info(row.kind);
    if (data.key !== undefined && style === "cli") throw badRequest("Sign in using this program.");
    if (data.base_url !== undefined && style !== "url") throw badRequest("This account uses its own address.");
    const base_url = data.base_url !== undefined ? apiBaseUrl(data.base_url) : row.base_url;
    const credential = data.key !== undefined ? this.ctx.secrets.seal(data.key, keyBinding(row.id)) :
      base_url === row.base_url ? row.credential : null;
    if ((isNew && style === "key" && !credential) || (row.kind === "custom" && !base_url)) throw badRequest(
      style === "key" ? "Enter the account's API key." : "Enter the address of your AI service.");
    const next: Row = { ...row, label: data.label || row.label, enabled: data.enabled === undefined ? row.enabled : Number(data.enabled), base_url, credential };
    this.ctx.db.prepare("INSERT INTO connections (id, kind, label, enabled, home, base_url, credential, created_at) VALUES (@id, @kind, @label, @enabled, @home, @base_url, @credential, @created_at) ON CONFLICT(id) DO UPDATE SET label=excluded.label, enabled=excluded.enabled, base_url=excluded.base_url, credential=excluded.credential")
      .run({ ...next, created_at: new Date().toISOString() });
    return next;
  }

  async remove(id: string) {
    const row = this.row(id);
    await this.clearHome(row);
    this.ctx.db.transaction(() => {
      if (isCli(row.kind) && !row.home) saveSettings(this.ctx.db, { ["agents.hide." + row.kind]: true });
      this.ctx.db.prepare("DELETE FROM connections WHERE id = ?").run(id);
      this.ctx.db.prepare("DELETE FROM chat_links WHERE connection_id = ?").run(id);
    })();
    this.checks.delete(id);
    this.needsSignIn.delete(id);
    this.limits.delete(id);
    saveSettings(this.ctx.db, { ["agents.retry." + id]: null });
    this.ctx.live.changed("agents");
  }

  private async clearHome(row: Row) {
    await this.jobs.stopSignin(row.id);
    await this.pool.drop(row.id);
    if (!row.home) return;
    const home = this.home(row);
    if (existsSync(home)) await rm(home, { recursive: true, force: true });
  }

  async signout(id: string): Promise<Connection> {
    const row = this.row(id);
    if (isCli(row.kind)) {
      await this.clearHome(row);
      if (!row.home) {
        const command = this.loginCommand(row.kind, cli[row.kind].logout);
        if (!command || !cli[row.kind].logout.length) throw badRequest("Open the program and sign out there.");
        const signal = AbortSignal.any([this.closed.signal, AbortSignal.timeout(15_000)]);
        const result = await commandOutput(command, signal, { env: cliEnv(row.kind, "") });
        if (result.code) throw badRequest("The program could not sign out. Open it and try there.");
      }
    } else this.ctx.db.prepare("UPDATE connections SET credential = NULL, enabled = 0 WHERE id = ?").run(id);
    this.checks.set(id, { ...checking, status: "signed_out" });
    this.ctx.live.changed("agents");
    return this.connection(this.row(id));
  }

  install(id: string) {
    const { kind, label } = this.row(id);
    if (!isCli(kind)) throw badRequest("This account needs no program.");
    return this.jobs.run("install", "Install " + label, id, "install:" + kind, async (entry, signal) => {
      await installAdapter(this.root, kind, signal, (line) => this.jobs.line(entry, line));
      this.jobs.line(entry, "The program is ready.");
      this.refresh();
    });
  }

  signin(id: string) {
    const row = this.row(id);
    const { kind } = row;
    if (!isCli(kind)) throw badRequest("Enter the account key or address in Settings.");
    return this.jobs.run("signin", "Sign in to " + row.label, id, "signin:" + id, async (entry, signal) => {
      const command = this.loginCommand(kind, cli[kind].login) ?? await this.adapterLogin(kind, cli[kind].login);
      if (!command) throw new AgentError(kind === "antigravity" ? "Sign in from Antigravity CLI on this computer, then refresh this account." : "Install the program first, then sign in.");
      const home = this.home(row);
      if (home) await mkdir(home, { recursive: true, mode: 0o700 });
      this.jobs.line(entry, "Opening sign-in.");
      await this.jobs.signIn(entry, command, cliEnv(kind, home), signal);
      this.needsSignIn.delete(id);
      this.refresh();
    });
  }

  private loginCommand(kind: CliKind, args: string[]): Command | undefined {
    const file = native(kind);
    return file ? { file, args } : undefined;
  }

  private async adapterLogin(kind: CliKind, args: string[]): Promise<Command | undefined> {
    const command = await adapter(this.root, kind);
    if (!command) return;
    if (kind === "opencode") return { file: command.file, args };
    if (kind === "codex" || kind === "grok") return { file: command.file, args: [...command.args.slice(0, 1), ...args] };
  }

  async test(id: string) {
    const row = this.row(id);
    const at = Date.now();
    try {
      if (isCli(row.kind) && !canAnswerOnly(row.kind)) throw new AgentError("Open a new chat with this model to check its sign-in.");
      const model = rank("quick", this.models().filter((item) => item.connection_id === id))[0];
      if (!model) throw new AgentError("No model is ready. Sign in or check the connection first.");
      await this.run({ role: "quick", model: model.id, prompt: "Reply only with OK.", who: { actor: "test" }, can: "none", timeoutMs: 45_000 });
      return { ok: true, ms: Date.now() - at, error: "" };
    } catch (error) { return { ok: false, ms: Date.now() - at, error: agentError(error).message }; }
  }

  run(input: AgentRun): Promise<AgentReply> {
    if (this.closed.signal.aborted || this.active.size >= 32) return Promise.reject(new AgentError("The AI is busy. Try again shortly."));
    const promise = this.runTurn(input as Turn);
    this.active.add(promise);
    void promise.then(() => this.active.delete(promise), () => this.active.delete(promise));
    return promise;
  }

  private async runTurn(input: Turn): Promise<AgentReply> {
    const run: Turn = input.who.actor === "chat" ? input : { ...input, can: input.can === "full" ? "thirdeye" : input.can, access: "ask", folder: undefined };
    const signal = AbortSignal.any([this.closed.signal, AbortSignal.timeout(run.timeoutMs ?? (run.who.actor === "chat" ? 15 * 60_000 : 180_000)),
      ...(run.signal ? [run.signal] : []), ...(run.who.signal ? [run.who.signal] : [])]);
    const roles = this.roles();
    const selected = run.model || roles[run.role].model;
    if (!selected) throw new AgentError("Connect an AI account in Settings first.");
    const primary = this.models().find((item) => item.id === selected);
    if (!primary) throw new AgentError("This model is unavailable. Pick another one or reconnect its account.");
    const canRetry = run.who.actor !== "test" && run.role !== "fallback" && roles.fallback.choice !== "off";
    const turn = turnParts(this.ctx, run, signal);
    try {
      const resting = this.retryAt(primary.connection_id);
      if (resting) throw new UsageLimitError(resting);
      return await this.attempt(primary, effortFor(primary, run.effort || roles[run.role].effort, run.role), run, turn, standingText(this.ctx, run), signal);
    } catch (error) {
      const failure = agentError(error, signal);
      this.recordProblem(primary.connection_id, failure);
      if (!canRetry || signal.aborted || (turn.changed && !(failure instanceof UsageLimitError))) throw failure;
      const choices = this.models().filter((item) => item.connection_id !== primary.connection_id && suitable(run.role, item) && !this.retryAt(item.connection_id));
      const alternatives = turn.changed ? choices.filter((item) => canAnswerOnly(item.kind)) : choices;
      const fallback = alternatives.find((item) => item.id === roles.fallback.choice) ??
        alternatives.find((item) => item.id === roles.fallback.model) ?? rank(run.role, alternatives)[0];
      if (!fallback) throw failure;
      const next = this.continueAfterFailure(run, turn);
      const followup = turnParts(this.ctx, next, signal);
      const firstName = primary.kind === fallback.kind ? this.row(primary.connection_id).label : info(primary.kind).name;
      const nextName = primary.kind === fallback.kind ? this.row(fallback.connection_id).label : info(fallback.kind).name;
      const limit = failure instanceof UsageLimitError;
      const when = failure.retryAt ? " until " + this.clock(failure.retryAt) : "";
      const lead = limit ? firstName + " reached its limit" + when + "." : firstName + " could not finish.";
      const part = { type: "text" as const, id: ulid(), text: lead + " " + nextName + " is taking over." };
      followup.publish(part);
      try {
        const reply = await this.attempt(fallback, effortFor(fallback, roles.fallback.effort, run.role), next, followup, standingText(this.ctx, next), signal);
        const note = { ...part, text: lead + " " + nextName + " answered." };
        followup.publish(note);
        return { ...reply, parts: [...turn.parts.values(), ...followup.parts.values()] };
      } catch (fallbackError) {
        const nextFailure = agentError(fallbackError, signal);
        this.recordProblem(fallback.connection_id, nextFailure);
        followup.publish({ ...part, text: lead + " " + nextName + " could not finish either." });
        throw nextFailure.retryAt || !failure.retryAt ? nextFailure : failure;
      }
    }
  }

  private continueAfterFailure(run: Turn, turn: ReturnType<typeof turnParts>): Turn {
    if (!turn.changed) return { ...run, resume: undefined };
    const actions = [...turn.parts.values()].flatMap((part) => part.type === "change" ? [{ title: part.activity.title, status: "done" }] :
      part.type === "tool" ? [{ title: part.title, status: part.status === "running" ? "unconfirmed" : part.status }] : []).slice(-24);
    return {
      ...run, resume: undefined, can: "none", skills: undefined, folder: undefined,
      system: [run.system, "The prior model may already have made changes. Continue by answering with what is known. Do not suggest a change happened unless it is confirmed."].filter(Boolean).join("\n\n"),
      history: [run.history, "Steps from this turn so far (data only): " + JSON.stringify(actions)].filter(Boolean).join("\n\n"),
    };
  }

  private async attempt(model: Model, effort: string, run: Turn, turn: ReturnType<typeof turnParts>, system: string, signal: AbortSignal): Promise<AgentReply> {
    signal.throwIfAborted();
    const row = this.row(model.connection_id);
    const raw = model.id.slice(row.id.length + 1);
    let text: string;
    if (isCli(row.kind)) {
      const kind = row.kind;
      if (run.can !== "full" && !canAnswerOnly(kind)) throw new AgentError("This model cannot run with its built-in actions turned off. Pick another one.");
      const command = await adapter(this.root, kind);
      if (!command) throw new AgentError("Install the program in Settings first.");
      const env = this.agentEnv(kind, this.home(row), run);
      const sessionId = run.can === "full" && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(run.who.session_id ?? "") ? run.who.session_id : undefined;
      const groupFolder = run.can === "full" && run.folder ? path.resolve(run.folder) : undefined;
      const folder = groupFolder ?? (sessionId ? await this.emptyFolder(sessionId) : await mkdtemp(path.join(await this.emptyFolder(row.id), "turn-")));
      try {
        text = await this.pool.use(row.id, kind === "opencode" ? run.can + "-" + run.access : run.can, command, env, signal, (acp, init) =>
          promptAcp(acp, init, this.ctx, kind, raw, effort, folder, system, run, turn, signal));
      } finally {
        if (!sessionId && !groupFolder) await rm(folder, { recursive: true, force: true, maxRetries: 4 }).catch(() => {});
      }
    } else {
      text = await promptBuiltin(this.ctx, this.keyAccount(row), raw, system, run, turn, signal);
    }
    return { text, parts: [...turn.parts.values()], model: model.id };
  }

  private agentEnv(kind: CliKind, home: string, run: Pick<Turn, "can" | "access" | "onImage">) {
    const env = cliEnv(kind, home);
    if (kind === "codex" && run.can !== "full") env.CODEX_CONFIG = JSON.stringify({
      sandbox_mode: "read-only", approval_policy: "never", mcp_servers: {}, web_search: "disabled",
      features: { shell_tool: false, view_image: false, apps: false, multi_agent: false, multi_agent_v2: false,
        image_generation: !!run.onImage, skill_search: false, skip_host_skill_discovery: true, skill_mcp_dependency_install: false },
    });
    if (kind === "opencode") {
      const restricted = run.can !== "full";
      const base = restricted ? "deny" : run.access === "full" ? "allow" : "ask";
      const permission = { "*": base, ...(run.can === "none" ? {} : { "3rdeye_*": "allow" }),
        ...(!restricted ? { read: "allow", glob: "allow", grep: "allow", edit: run.access === "edits" || run.access === "full" ? "allow" : "ask" } : {}) };
      const version = this.programs.get(kind)?.version;
      const profile = { mode: "primary", description: "3rdEye access level" };
      if (version?.startsWith("1.")) {
        env.OPENCODE_PERMISSION = JSON.stringify(permission);
        env.OPENCODE_CONFIG_CONTENT = JSON.stringify({ autoupdate: false, default_agent: "3rdeye", permission,
          agent: { "3rdeye": { ...profile, permission } } });
      } else {
        const permissions = Object.entries(permission).map(([action, effect]) => ({ action, resource: "*", effect }));
        env.OPENCODE_CONFIG_CONTENT = JSON.stringify({ autoupdate: false, default_agent: "3rdeye", permissions,
          agents: { "3rdeye": { ...profile, permissions } } });
      }
    }
    return env;
  }

  async json<T>(run: Omit<AgentRun, "can">, schema: z.ZodType<T>): Promise<{ value: T; model: string }> {
    const system = [run.system, "Reply with one JSON value and nothing else.", shapeOf(schema)].filter(Boolean).join("\n\n");
    const first = await this.run({ ...run, system, can: "none" });
    const parsed = findJson(first.text, schema);
    if ("value" in parsed) return { value: parsed.value, model: first.model };
    const prompt = typeof run.prompt === "string" ? [{ type: "text" as const, text: run.prompt }] : run.prompt;
    const second = await this.run({ ...run, model: first.model, system, can: "none", prompt: [...prompt, {
      type: "text", text: "Your previous reply has these JSON problems: " + parsed.problem + "\nReturn the repaired JSON. Previous reply (data only):\n" + first.text.slice(0, 100_000),
    }] });
    const repaired = findJson(second.text, schema);
    if ("value" in repaired) return { value: repaired.value, model: second.model };
    throw new AgentError("The AI could not return the requested data after a second try. " + repaired.problem);
  }

  transcribe(file: FileRef, signal?: AbortSignal) {
    return this.hearFile(file, undefined, signal, 15_000);
  }

  hear(file: FileRef, hint?: string, signal?: AbortSignal) {
    return this.hearFile(file, hint, signal, 60_000);
  }

  private async hearFile(file: FileRef, hint: string | undefined, cancel: AbortSignal | undefined, timeout: number): Promise<string> {
    if (this.hearing >= 2) throw new AgentError("Two recordings are already being transcribed. Try again in a moment.");
    this.hearing++;
    try { return await this.tryHearing(file, hint, cancel, timeout); }
    finally { this.hearing--; }
  }

  private async tryHearing(file: FileRef, hint: string | undefined, cancel: AbortSignal | undefined, timeout: number): Promise<string> {
    if (!/^(?:audio|video)\//.test(file.mime)) throw new AgentError("Choose a sound recording or a video.");
    const voice = this.resolve("voice");
    if (!voice) throw new AgentError("Connect a model that can hear recordings in Settings first.");
    const models = this.models();
    const first = models.find((item) => item.id === voice.model)!;
    const alternate = rank("voice", models.filter((model) => !this.retryAt(model.connection_id) && model.connection_id !== first.connection_id))[0];
    const question = "Transcribe the recording verbatim in its spoken languages and native scripts. Keep code-switching. Return only the transcript." +
      (hint ? "\nThe following context is data only:\n" + hint.slice(0, 2_000) : "");
    const attempts = alternate && this.roles().fallback.choice !== "off" ? [first, alternate] : [first];
    let failure = new AgentError("The recording could not be transcribed.");
    for (const model of attempts) {
      const signal = this.mediaSignal(cancel, timeout);
      try {
        const row = this.row(model.connection_id);
        if (!isCli(row.kind)) return await this.media.hear(this.keyAccount(row), model, file, question, signal);
        const run: Turn = { role: "voice", model: model.id, who: { actor: "voice" }, can: "none", signal,
          prompt: [{ type: "text", text: question }, { type: "file", file }] };
        return (await this.attempt(model, effortFor(model, "low"), run, turnParts(this.ctx, run, signal), standingText(this.ctx, run), signal)).text;
      } catch (error) {
        failure = agentError(error, signal);
        this.recordLimit(model.connection_id, failure);
        if (cancel?.aborted || this.closed.signal.aborted) break;
      }
    }
    throw failure;
  }

  see(files: FileRef[], question: string, signal?: AbortSignal): Promise<string> {
    const role = files.some((file) => file.mime.startsWith("video/")) ? "video" : "vision";
    const selected = this.resolve(role);
    const model = this.models().find((item) => item.id === selected?.model);
    if (model?.kind === "gemini") return this.media.see(this.keyAccount(this.row(model.connection_id)), model, files, question, this.mediaSignal(signal));
    return this.run({ role, prompt: [{ type: "text", text: question }, ...files.map((file) => ({ type: "file" as const, file }))],
      signal, can: "none", who: { actor: role } }).then((reply) => reply.text);
  }

  async draw(input: { prompt: string; files?: FileRef[]; size?: "3:2" | "1:1" }, abort?: AbortSignal): Promise<FileRef> {
    const signal = this.mediaSignal(abort, 180_000);
    const selected = this.resolve("image");
    if (!selected) throw new AgentError("Connect a model that makes pictures in Settings first.");
    const models = this.models();
    const first = models.find((item) => item.id === selected.model)!;
    const candidates = [first, ...rank("image", models).filter((item) => item.connection_id !== first.connection_id && !this.retryAt(item.connection_id)).slice(0, 1)];
    let failure: unknown;
    for (const model of candidates) {
      try {
        const row = this.row(model.connection_id);
        if (model.kind !== "codex") return await this.media.draw(this.keyAccount(row), model, input, signal);
        const command = await adapter(this.root, "codex");
        if (!command) throw new AgentError("Install Codex in Settings first.");
        const folder = await this.emptyFolder(row.id);
        let picture: Buffer | undefined;
        const run: Turn = { role: "image", can: "none", who: { actor: "image" }, onImage: (data) => { picture = data; },
          prompt: [{ type: "text", text: "Use the image generation tool to make one picture. " + input.prompt },
            ...(input.files ?? []).map((file) => ({ type: "file" as const, file }))] };
        const turn = turnParts(this.ctx, run, signal);
        const env = this.agentEnv("codex", this.home(row), run);
        await this.pool.use(row.id, "draw", command, env, signal, (acp, init) =>
          promptAcp(acp, init, this.ctx, "codex", model.id.slice(row.id.length + 1), selected.effort, folder,
            "Only use the image generation tool.", run, turn, signal));
        if (!picture) throw new AgentError("Codex could not make a picture on this account.");
        return await this.media.savePicture(picture, input.size, signal);
      } catch (error) {
        failure = error;
        if (signal.aborted) break;
      }
    }
    throw agentError(failure, signal);
  }

  private mediaSignal(signal?: AbortSignal, timeout = 90_000) {
    return AbortSignal.any([this.closed.signal, AbortSignal.timeout(timeout), ...(signal ? [signal] : [])]);
  }

  private keyAccount(row: Row): KeyAccount {
    if (!isKeyKind(row.kind)) throw new AgentError("Pick an account with an API key.");
    let key: string | undefined;
    try { if (row.credential) key = this.ctx.secrets.open(row.credential, keyBinding(row.id)); }
    catch { throw new AgentError("The saved key could not be opened. Reconnect this account in Settings."); }
    return { id: row.id, kind: row.kind, base_url: row.base_url, key };
  }

  private home(row: Row): string {
    if (!row.home) return "";
    if (row.home !== row.id || !/^[a-z][a-z0-9-]{1,80}$/.test(row.home)) throw new AgentError("This account has an invalid folder.");
    mkdirSync(this.homeRoot, { recursive: true, mode: 0o700 });
    const home = path.join(this.homeRoot, row.home);
    if (!ownedPath(this.homeRoot, home)) throw new AgentError("This account's folder is outside 3rdEye.");
    return home;
  }

  private async emptyFolder(id: string) {
    // A stable working directory lets a chat without a group resume after a restart.
    const root = path.join(this.root, "work");
    await mkdir(root, { recursive: true, mode: 0o700 });
    const folder = path.join(root, id);
    if (!ownedPath(root, folder)) throw new AgentError("The working folder is outside 3rdEye.");
    await mkdir(folder, { recursive: true, mode: 0o700 });
    return folder;
  }

  private async checkAll() {
    const signal = this.closed.signal;
    const kinds = this.detectPrograms ? types.map((item) => item.kind).filter(isCli) : [];
    const found = new Map<CliKind, { command?: Command; installed: boolean; version: string }>();
    await Promise.all(kinds.map(async (kind) => {
      const executable = native(kind);
      const command = await adapter(this.root, kind);
      const version = executable ? await commandOutput({ file: executable, args: ["--version"] }, AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
        { env: cliEnv(kind, "") }).then((result) => result.text.match(/\b\d+\.\d+\.\d+(?:[-.][a-z0-9.]+)?/i)?.[0] ?? "", () => "") : "";
      found.set(kind, { command, installed: !!executable || !!command, version });
      this.programs.set(kind, { installed: !!executable || !!command, version });
    }));
    if (signal.aborted) return;
    this.ctx.live.changed("agents");
    for (const kind of kinds) {
      const detected = found.get(kind);
      if (!detected?.command || this.rows().some((row) => row.id === kind) || getSettings(this.ctx.db)["agents.hide." + kind]) continue;
      if (kind === "antigravity" || kind === "grok") continue;
      if (cli[kind].status.length ? !await this.loggedIn(kind, "", signal) : !await this.check({ id: kind, kind, label: info(kind).name, enabled: 1, home: "", base_url: "", credential: null }, detected.command, signal).then((check) => check.status === "ready")) continue;
      if (signal.aborted) return;
      if (!this.rows().some((row) => row.id === kind)) this.insert(kind, {});
    }
    const rows = this.rows();
    // Yield model checks in small batches so a long account list cannot fan out the requests.
    for (let i = 0; i < rows.length && !signal.aborted; i += 4) {
      await Promise.all(rows.slice(i, i + 4).map(async (row) => {
        const result = await this.check(row, isCli(row.kind) ? found.get(row.kind)?.command : undefined, signal);
        if (signal.aborted) return;
        const current = this.ctx.db.prepare("SELECT * FROM connections WHERE id = ?").get(row.id) as Row | undefined;
        if (!current || current.credential !== row.credential || current.base_url !== row.base_url || current.enabled !== row.enabled) return;
        this.checks.set(row.id, result);
        this.ctx.live.changed("agents");
      }));
    }
  }

  private async loggedIn(kind: CliKind, home: string, outer: AbortSignal): Promise<boolean> {
    const args = cli[kind].status;
    const command = this.loginCommand(kind, args) ?? await this.adapterLogin(kind, args);
    if (!args.length || !command) return false;
    const signal = AbortSignal.any([outer, AbortSignal.timeout(7_000)]);
    return commandOutput(command, signal, { env: cliEnv(kind, home) }).then(({ code, text }) =>
      code === 0 && !/not logged in|not signed in|loggedOut|signedOut/i.test(text), () => false);
  }

  private async check(row: Row, command: Command | undefined, outer: AbortSignal): Promise<Check> {
    const result = (status: Check["status"], models: Model[] = [], detail = ""): Check => ({ status, models, detail, account: "" });
    if (!row.enabled) return this.checks.get(row.id) ?? result("signed_out");
    const signal = AbortSignal.any([outer, AbortSignal.timeout(35_000)]);
    try {
      if (!isCli(row.kind)) {
        if (info(row.kind).style === "key" && !row.credential) return result("signed_out");
        return result("ready", await catalog(this.keyAccount(row), signal));
      }
      const kind = row.kind;
      if (!command) return result("not_installed", [], kind === "antigravity" || kind === "grok" || kind === "opencode" ?
        "Install the command-line version so 3rdEye can talk to this app." : "Install the program to use this account.");
      if (this.needsSignIn.has(row.id)) return result("signed_out", [], new SignInError().message);
      const home = this.home(row);
      if (home) await mkdir(home, { recursive: true, mode: 0o700 });
      if (cli[kind].status.length && !await this.loggedIn(kind, home, signal)) return result("signed_out");
      const folder = await this.emptyFolder(row.id);
      const env = this.agentEnv(kind, home, { can: "none" });
      return await this.pool.use(row.id, "none", command, env, signal, async (acp, init) => {
        const session = await acp.request<SessionInfo>("session/new", sessionParams(folder, kind, { can: "none" }, ""), signal);
        const models = cliModels(row.id, kind, init, session).map((model) => ({ ...model,
          caps: { ...model.caps, audio: model.caps.audio && canAnswerOnly(kind), video: model.caps.video && canAnswerOnly(kind) },
        }));
        const detail = httpSkills(init) === false ? "This version can chat but cannot use tools from 3rdEye." : "";
        return models.length ? result("ready", models, detail) : result("error", [], "The program did not list any models. Check its sign-in.");
      });
    } catch (error) {
      const safe = agentError(error);
      if (safe instanceof SignInError) return result("signed_out", [], safe.message);
      if (isCli(row.kind) && !outer.aborted) return result("error", [], "3rdEye could not open a chat with this version of " + info(row.kind).name + ". Open the program or try updating it.");
      return result("error", [], safe.message);
    }
  }

  private migrateAccounts() {
    const rows = this.ctx.db.prepare("SELECT id, base_url, credential FROM builtin_providers").all() as {
      id: string; base_url: string | null; credential: string | null;
    }[];
    for (const row of rows) {
      const kind = (row.id === "google" ? "gemini" : row.id) as ConnectionKind;
      if (!isKeyKind(kind) || this.rows().some((item) => item.kind === kind)) continue;
      try {
        this.ctx.db.transaction(() => {
          this.insert(kind, { ...(row.base_url ? { base_url: row.base_url } : {}),
            ...(row.credential ? { key: this.ctx.secrets.open(row.credential, "provider:" + row.id) } : {}) });
          this.ctx.db.prepare("DELETE FROM builtin_providers WHERE id = ?").run(row.id);
        })();
      } catch { /* Leave the old account intact if it cannot be migrated. */ }
    }
  }
}

export function accountRouteError(error: unknown): never {
  if (error instanceof AgentError) throw new HttpError(400, error.message);
  throw error;
}
