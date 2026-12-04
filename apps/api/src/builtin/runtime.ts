import { EventEmitter, on } from "node:events";
import { ulid } from "ulid";
import type { ProviderKeyInput } from "@thirdeye/contract";
import type { Db } from "../db/index.js";
import { HttpError } from "../errors.js";
import type { McpOptions } from "../mcp/server.js";
import {
  OpencodeError, type MessageWithParts, type OpencodeApi, type OpencodeEvent, type PermissionRuleset,
  type PromptInput, type ProviderAuthAuthorization, type Session, type SessionStatus,
} from "../opencode/api.js";
import type { SecretStore } from "../secrets.js";
import { readCompletion, type ModelMessage, type ModelToolCall } from "./completions.js";
import { systemInstructions, userContent } from "./instructions.js";
import { BuiltinProviders } from "./providers.js";
import { connectTools } from "./tools.js";

const MAX_STEPS = 12;
const TURN_TIMEOUT_MS = 180_000;
const HISTORY_TURNS = 16;
const MAX_CONTEXT_BYTES = 24 * 1024 * 1024;
const NEW_CHAT = "New conversation";

type SessionRow = { id: string; title: string; created: number; updated: number; permission: string | null };
type MessageRow = { info: string; parts: string };
type ActiveTurn = { controller: AbortController; task: Promise<MessageWithParts> };
type Assistant = Extract<MessageWithParts["info"], { role: "assistant" }>;
type AssistantPart = MessageWithParts["parts"][number];
type ToolPart = Extract<AssistantPart, { type: "tool" }>;

function jsonArgs(value: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(value || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

function toolAllowed(name: string, session: Session, input: PromptInput): boolean {
  const raw = name.replace(/^home_/, "");
  if (input.tools?.["*"] === false || input.tools?.[name] === false || input.tools?.[raw] === false) return false;
  const applicable = session.permission?.findLast((rule) => rule.pattern === "*" &&
    (rule.permission === "*" || rule.permission === name || rule.permission === raw));
  return !applicable || applicable.action === "allow";
}

function safeModelError(error: unknown, signal: AbortSignal): NonNullable<Assistant["error"]> {
  if (signal.aborted) {
    const timedOut = (signal.reason as { name?: string } | undefined)?.name === "TimeoutError";
    return { name: "MessageAbortedError", data: { message: timedOut ? "The built-in agent exceeded its time limit" : "The request was stopped" } };
  }
  const message = error instanceof OpencodeError || error instanceof HttpError ? error.message : "The built-in agent could not finish this request";
  return { name: "UnknownError", data: { message } };
}

function plainWire(message: ModelMessage): ModelMessage {
  if (message.role !== "assistant") return message;
  const { reasoning_details: _reasoning, ...assistant } = message;
  const calls = assistant.tool_calls?.map(({ extra_content: _extra, ...call }) => call);
  return { ...assistant, ...(calls ? { tool_calls: calls } : {}) };
}

export class BuiltinRuntime implements OpencodeApi {
  readonly runtime = "builtin" as const;
  private readonly providers: BuiltinProviders;
  private readonly stream = new EventEmitter();
  private readonly active = new Map<string, ActiveTurn>();
  private closing = false;

  constructor(private readonly deps: {
    db: Db; vaultDir: string; seedDir?: string; secrets: SecretStore; tools: McpOptions;
    fetcher?: typeof fetch; timeoutMs?: number; maxSteps?: number;
  }) {
    this.providers = new BuiltinProviders(deps.db, deps.secrets, deps.fetcher);
    this.stream.setMaxListeners(0);
  }

  /** Without a provider the agents cannot work: captures wait and scheduled checks are skipped. */
  async health() { return !this.closing && this.providers.ready(); }
  async listProviders() { return this.providers.list(); }
  async configProviders() {
    const { all, connected } = await this.providers.list();
    return all.filter(({ id }) => connected.includes(id));
  }
  async authMethods() { return this.providers.methods(); }
  async oauthAuthorize(): Promise<ProviderAuthAuthorization> { throw new OpencodeError(400, "This runtime uses API keys"); }
  async oauthCallback(): Promise<void> { throw new OpencodeError(400, "This runtime uses API keys"); }
  async setApiKey(id: string, key: string) { this.providers.configure(id, { key }); }
  async configureProvider(id: string, input: ProviderKeyInput) { this.providers.configure(id, input); }
  async removeAuth(id: string) { this.providers.remove(id); }
  async dispose() { this.providers.clearCache(); }

  private session(row: SessionRow): Session {
    return {
      id: row.id, slug: row.id, projectID: "thirdeye", directory: this.deps.vaultDir, version: "builtin",
      title: row.title, time: { created: row.created, updated: row.updated },
      ...(row.permission ? { permission: JSON.parse(row.permission) as PermissionRuleset } : {}),
    };
  }

  private requireSession(sessionID: string): Session {
    const row = this.deps.db.prepare("SELECT * FROM builtin_sessions WHERE id = ?").get(sessionID) as SessionRow | undefined;
    if (!row) throw new OpencodeError(404, "Chat session not found");
    return this.session(row);
  }

  async listSessions(): Promise<Session[]> {
    return (this.deps.db.prepare("SELECT * FROM builtin_sessions ORDER BY updated DESC, id DESC").all() as SessionRow[])
      .map((row) => this.session(row));
  }

  async createSession(title?: string, permission?: PermissionRuleset): Promise<Session> {
    if (this.closing) throw new OpencodeError(503, "The built-in runtime is shutting down");
    const time = Date.now();
    const row = { id: `builtin-${ulid()}`, title: title || NEW_CHAT, created: time, updated: time, permission: permission ? JSON.stringify(permission) : null };
    this.deps.db.prepare("INSERT INTO builtin_sessions (id,title,created,updated,permission) VALUES (@id,@title,@created,@updated,@permission)").run(row);
    return this.session(row);
  }

  async deleteSession(sessionID: string): Promise<void> {
    await this.abort(sessionID);
    this.deps.db.prepare("DELETE FROM builtin_sessions WHERE id = ?").run(sessionID);
  }

  async sessionStatus(): Promise<Record<string, SessionStatus>> {
    return Object.fromEntries([...this.active.keys()].map((id) => [id, { type: "busy" as const }]));
  }

  async abort(sessionID: string): Promise<void> {
    const active = this.active.get(sessionID);
    active?.controller.abort();
    await active?.task.catch(() => {});
  }

  async shutdown(): Promise<void> {
    this.closing = true;
    await Promise.all([...this.active.keys()].map((id) => this.abort(id)));
  }

  async messages(sessionID: string): Promise<MessageWithParts[]> {
    this.requireSession(sessionID);
    return (this.deps.db.prepare("SELECT info, parts FROM builtin_messages WHERE session_id = ? ORDER BY seq").all(sessionID) as MessageRow[])
      .map(({ info, parts }) => ({ info: JSON.parse(info), parts: JSON.parse(parts) }));
  }

  async deleteMessage(sessionID: string, messageID: string): Promise<void> {
    this.requireSession(sessionID);
    this.deps.db.prepare("DELETE FROM builtin_messages WHERE session_id = ? AND id = ?").run(sessionID, messageID);
  }

  private save(message: MessageWithParts, wire: ModelMessage[]): void {
    this.deps.db.prepare(`INSERT INTO builtin_messages (id,session_id,info,parts,wire) VALUES (?,?,?,?,?)
      ON CONFLICT (id) DO UPDATE SET info=excluded.info, parts=excluded.parts, wire=excluded.wire`).run(
      message.info.id, message.info.sessionID, JSON.stringify(message.info), JSON.stringify(message.parts), JSON.stringify(wire),
    );
  }

  private context(sessionID: string, provider: string, model: string, budget: number): ModelMessage[] {
    const rows = this.deps.db.prepare(`SELECT seq, length(CAST(wire AS BLOB)) AS size,
      json_extract(info, '$.role') AS role, json_extract(info, '$.providerID') AS provider,
      json_extract(info, '$.modelID') AS model
      FROM builtin_messages WHERE session_id = ? ORDER BY seq DESC LIMIT ?`).all(sessionID, HISTORY_TURNS * 2) as
      { seq: number; size: number; role: string; provider: string | null; model: string | null }[];
    const select = this.deps.db.prepare("SELECT wire FROM builtin_messages WHERE seq = ?").pluck();
    const groups: ModelMessage[][] = [];
    let turn: typeof rows = [];
    for (const row of rows) {
      turn.unshift(row);
      if (row.role !== "user") continue;
      budget -= turn.reduce((size, part) => size + part.size, 0);
      if (budget < 0) break;
      groups.unshift(turn.flatMap((part) => {
        const wire = JSON.parse(select.get(part.seq) as string) as ModelMessage[];
        return part.provider === provider && part.model === model ? wire : wire.map(plainWire);
      }));
      turn = [];
    }
    return groups.flat();
  }

  async prompt(sessionID: string, input: PromptInput, signal?: AbortSignal): Promise<MessageWithParts> {
    if (this.closing) throw new OpencodeError(503, "The built-in runtime is shutting down");
    if (this.active.has(sessionID)) throw new OpencodeError(409, "This session already has a running request");
    const session = this.requireSession(sessionID);
    const controller = new AbortController();
    const deadline = AbortSignal.any([controller.signal, AbortSignal.timeout(this.deps.timeoutMs ?? TURN_TIMEOUT_MS), ...(signal ? [signal] : [])]);
    const task = Promise.resolve().then(() => this.turn(session, input, deadline));
    this.active.set(sessionID, { controller, task });
    try {
      return await task;
    } finally {
      this.active.delete(sessionID);
    }
  }

  private async turn(session: Session, input: PromptInput, signal: AbortSignal): Promise<MessageWithParts> {
    const { db, vaultDir, seedDir } = this.deps;
    const sessionID = session.id;
    const created = Date.now();
    const model = { ...input.model, ...(input.variant ? { variant: input.variant } : {}) };
    const userId = ulid();
    const messageID = ulid();
    const info: Assistant = {
      id: messageID, sessionID, role: "assistant", time: { created }, parentID: userId, ...model,
      agent: input.agent, mode: "primary", path: { cwd: vaultDir, root: vaultDir }, cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    };
    const reply: MessageWithParts = { info, parts: [] };
    const ownWire: ModelMessage[] = [];
    let wroteUser = false;
    let tools: Awaited<ReturnType<typeof connectTools>> | undefined;
    const emitPart = (part: AssistantPart) => this.emit("message.part.updated", { sessionID, part });
    this.emit("session.status", { sessionID, status: { type: "busy" } });
    this.emit("message.updated", { sessionID, info });
    try {
      const content = await userContent(db, input.parts, signal);
      signal.throwIfAborted();
      const instructions = systemInstructions(db, vaultDir, seedDir, input.agent, input.system);
      const userMessage: ModelMessage = { role: "user", content };
      const budget = MAX_CONTEXT_BYTES - Buffer.byteLength(JSON.stringify(userMessage)) - Buffer.byteLength(instructions) - 512_000;
      if (budget < 0) throw new OpencodeError(400, "This message exceeds the context size limit");
      const history: ModelMessage[] = [
        { role: "system", content: instructions }, ...this.context(sessionID, model.providerID, model.modelID, budget), userMessage,
      ];
      this.save({ info: { id: userId, sessionID, role: "user", time: { created }, agent: input.agent, model },
        parts: input.parts.map((part) => ({ ...part, id: ulid(), sessionID, messageID: userId })) }, [userMessage]);
      wroteUser = true;
      this.save(reply, ownWire);
      const firstText = input.parts.find((part) => part.type === "text" && !part.synthetic && !part.ignored && part.text.trim());
      const title = firstText?.type === "text" ? firstText.text.trim().replace(/\s+/g, " ").slice(0, 80) : "";
      db.prepare("UPDATE builtin_sessions SET updated = ?, title = CASE WHEN title = ? AND ? <> '' THEN ? ELSE title END WHERE id = ?")
        .run(created, NEW_CHAT, title, title, sessionID);
      if (input.tools?.["*"] !== false) {
        tools = await connectTools(db, this.deps.tools);
      }
      const definitions = tools?.definitions.filter((tool) => toolAllowed(tool.function.name, session, input)) ?? [];
      const allowed = new Set(definitions.map((tool) => tool.function.name));

      for (let step = 0; step < (this.deps.maxSteps ?? MAX_STEPS); step++) {
        signal.throwIfAborted();
        const effort = model.variant ? model.providerID === "openrouter" ? { reasoning: { effort: model.variant } }
          : { reasoning_effort: model.variant } : {};
        const response = await this.providers.request(model.providerID, "chat/completions", signal, {
          model: model.modelID, messages: history, stream: true,
          ...(definitions.length ? { tools: definitions } : {}), ...effort,
        });
        let textPart: Extract<AssistantPart, { type: "text" }> | undefined;
        const completion = await readCompletion(response, (delta) => {
          if (!textPart) {
            textPart = { id: ulid(), sessionID, messageID, type: "text", text: "" };
            reply.parts.push(textPart);
            emitPart(textPart);
          }
          textPart.text += delta;
          this.emit("message.part.delta", { sessionID, messageID, partID: textPart.id, field: "text", delta });
        });
        const { text, calls, reasoning } = completion;
        const assistantMessage: ModelMessage = {
          role: "assistant", content: text || null, ...(calls.length ? { tool_calls: calls } : {}),
          ...(model.providerID === "openrouter" && reasoning.length ? { reasoning_details: reasoning } : {}),
        };
        if (!calls.length) {
          ownWire.push(assistantMessage);
          info.finish = "stop";
          break;
        }
        if (!tools || !allowed.size) throw new OpencodeError(502, "The provider attempted a tool call while tools were disabled");
        ownWire.push(assistantMessage);
        const results: ModelMessage[] = [];
        for (const call of calls) {
          const toolResult = await this.runTool(call, tools, allowed, reply, signal, emitPart);
          results.push({ role: "tool", tool_call_id: call.id, content: toolResult });
          // Keep the saved provider history structurally complete if the process stops mid-step.
          const unfinished = calls.slice(results.length).map(({ id }): ModelMessage => ({
            role: "tool", tool_call_id: id, content: "This tool call did not complete.",
          }));
          this.save(reply, [...ownWire, ...results, ...unfinished]);
        }
        ownWire.push(...results);
        history.push(assistantMessage, ...results);
        if (Buffer.byteLength(JSON.stringify(history)) > MAX_CONTEXT_BYTES) throw new OpencodeError(502, "The agent exceeded the context size limit");
      }
      signal.throwIfAborted();
      if (!info.finish) throw new OpencodeError(502, "The agent reached its tool-step limit");
    } catch (error) {
      info.error = safeModelError(error, signal);
      this.emit("session.error", { sessionID, error: info.error });
    } finally {
      await tools?.close();
      info.time.completed = Date.now();
      if (wroteUser) {
        this.save(reply, ownWire);
        db.prepare("UPDATE builtin_sessions SET updated = ? WHERE id = ?").run(info.time.completed, sessionID);
      }
      this.emit("session.idle", { sessionID });
    }
    return reply;
  }

  private async runTool(
    call: ModelToolCall, tools: Awaited<ReturnType<typeof connectTools>>, allowed: Set<string>, reply: MessageWithParts,
    signal: AbortSignal, emit: (part: ToolPart) => void,
  ): Promise<string> {
    const start = Date.now();
    const input = jsonArgs(call.function.arguments);
    const name = allowed.has(call.function.name) ? call.function.name : "unavailable_tool";
    const part: ToolPart = {
      id: ulid(), sessionID: reply.info.sessionID, messageID: reply.info.id, type: "tool", callID: ulid(), tool: name,
      state: { status: "running", input: input ?? {}, time: { start } },
    };
    reply.parts.push(part);
    emit({ ...part });
    let result: { text: string; error: boolean };
    if (signal.aborted) result = { text: "This tool call did not complete.", error: true };
    else if (!input || name === "unavailable_tool") result = { text: "Invalid arguments or an unavailable tool.", error: true };
    else result = await tools.call(name, input, signal);
    const time = { start, end: Date.now() };
    part.state = result.error
      ? { status: "error", input: input ?? {}, error: result.text, time }
      : { status: "completed", input: input!, output: result.text, title: name, metadata: {}, time };
    emit(part);
    return result.text;
  }

  private emit(type: string, properties: Record<string, unknown>): void {
    this.stream.emit("event", { type, properties } satisfies OpencodeEvent);
  }

  async subscribe(signal: AbortSignal): Promise<AsyncIterable<OpencodeEvent>> {
    const events = on(this.stream, "event", { signal });
    const timer = setInterval(() => this.emit("server.heartbeat", {}), 10_000);
    timer.unref();
    return (async function* () {
      try {
        yield { type: "server.connected", properties: {} };
        for await (const [event] of events) yield event as OpencodeEvent;
      } catch (error) {
        if (!signal.aborted) throw error;
      } finally {
        clearInterval(timer);
        await events.return?.();
      }
    })();
  }

  async rejectPermission() {}
  async rejectQuestion() {}
  async mcpStatus() { return { home: { status: "connected" } }; }
  async mcpConnect() {}
}
