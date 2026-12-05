import { ulid } from "ulid";
import type { ConnectionKind, Model, ModelCaps } from "@thirdeye/contract/agents";
import type { ChatPart } from "@thirdeye/contract/chat";
import { AgentError, type AppContext, type PromptPart } from "../context.js";
import type { Acp } from "./acp.js";
import { usageLimit } from "./errors.js";
import type { Permission, ToolPart, Turn, TurnParts } from "./turn.js";
import { plainDisplay, safeDisplay } from "./turn.js";

type ObjectData = Record<string, unknown>;
const record = (value: unknown): ObjectData => value && typeof value === "object" ? value as ObjectData : {};
const records = (value: unknown): ObjectData[] => Array.isArray(value) ? value.map(record) : [];
const str = (value: unknown): string => typeof value === "string" ? value : "";
const options = (value: unknown): ObjectData[] => records(value).flatMap((option) => option.options ? options(option.options) : [option]);
const optionFor = (info: ObjectData, category: string) => records(info.configOptions).find((option) => option.category === category || option.id === category);
export type SessionInfo = ObjectData & { sessionId: string };

export function cliModels(id: string, kind: ConnectionKind, init: unknown, info: SessionInfo): Model[] {
  const state = record(info.models);
  const modelOption = optionFor(info, "model");
  const effortOption = optionFor(info, "thought_level") ?? optionFor(info, "effort");
  const entries = records(state.availableModels);
  const input = record(record(record(init).agentCapabilities).promptCapabilities);
  const models = new Map<string, Model>();
  for (const entry of entries.length ? entries : options(modelOption?.options)) {
    const raw = str(entry.modelId ?? entry.value);
    if (!raw) continue;
    const [, model = raw, effort = ""] = /^(.*)\[([^\]]+)\]$/.exec(raw) ?? [];
    const caps: ModelCaps = { image: input.image === true, audio: input.audio === true,
      video: input.video === true, draws: kind === "codex" && /gpt-.*(?:sol|terra|luna|codex)/i.test(model), acts: true };
    const base = models.get(model) ?? {
      id: id + "/" + model, connection_id: id, kind, name: str(entry.name).replace(/\s*[\[(](?:minimal|low|medium|high|xhigh|max|ultra)[\])]$/i, ""),
      blurb: str(entry.description).slice(0, 240), caps, free: /(?:^|[:/-])free(?:$|[:/-])/i.test(model), starred: false,
      default_effort: str(effortOption?.currentValue), efforts: options(effortOption?.options).map((item) => str(item.value)).filter(Boolean),
    };
    if (effort && !base.efforts.includes(effort)) base.efforts.push(effort);
    if (effort && (state.currentModelId === raw || (!base.default_effort && effort === "medium"))) base.default_effort = effort;
    models.set(model, base);
  }
  for (const model of models.values()) if (!model.efforts.includes(model.default_effort)) model.default_effort = model.efforts[0] ?? "";
  return [...models.values()];
}

export function httpSkills(init: unknown): boolean | undefined {
  const agent = record(record(init).agentCapabilities);
  const mcp = record(agent.mcpCapabilities ?? agent.mcp_capabilities);
  return typeof mcp.http === "boolean" ? mcp.http : Object.keys(mcp).length ? false : undefined;
}

export function sessionParams(cwd: string, kind: ConnectionKind, run: Pick<Turn, "can" | "access">, system: string, mcp?: { url: string; token: string }): ObjectData {
  const restricted = run.can !== "full";
  const permissionMode = restricted ? "default" : run.access === "full" ? "bypassPermissions" : run.access === "edits" ? "acceptEdits" : "default";
  return {
    cwd, mcpServers: mcp?.url ? [{ name: "3rdeye", type: "http", url: mcp.url, headers: [{ name: "Authorization", value: "Bearer " + mcp.token }] }] : [],
    ...(system ? { systemPrompt: { mode: "append", content: [{ type: "text", text: system }] } } : {}),
    ...(kind === "grok" ? { _meta: { rules: system, yoloMode: run.can === "full" && run.access === "full", autoMode: false } } : {}),
    ...(kind === "claude" ? { _meta: { claudeCode: { options: {
      ...(restricted ? { tools: [], settingSources: [], strictMcpConfig: true } : {}),
      allowDangerouslySkipPermissions: !restricted && run.access === "full",
      permissionMode,
    } } } } : {}),
  };
}

const loaded = new WeakMap<Acp, { id: string; fingerprint: string; info: SessionInfo;
  skill?: { url: string; token: string; end(): void }; who: TurnParts["who"] }>();

export async function promptAcp(acp: Acp, init: unknown, ctx: AppContext, kind: ConnectionKind, model: string, effort: string,
  cwd: string, system: string, run: Turn, turn: TurnParts, signal: AbortSignal): Promise<string> {
  const withSkills = run.can !== "none" && httpSkills(init) !== false;
  if (run.can === "thirdeye" && !withSkills) throw new AgentError("This version cannot use tools from 3rdEye. Update the program or pick another model.");
  const tools = new Map<string, ToolPart>();
  const permissions = acpPermission(turn, run, signal, tools);
  const update = updateParts(turn, run, tools);
  const fingerprint = JSON.stringify([cwd, system, run.can, run.access, run.skills]);
  let session = loaded.get(acp);
  if (!session || session.id !== run.resume || session.fingerprint !== fingerprint) {
    session?.skill?.end();
    loaded.delete(acp);
    const who = { ...turn.who };
    const skill = withSkills ? ctx.skills.session(who, run.skills) : undefined;
    const params = sessionParams(cwd, kind, run, system, skill);
    const canLoad = record(record(init).agentCapabilities).loadSession === true;
    let info: SessionInfo | undefined;
    try {
      if (run.resume && canLoad) {
        // Load replays prior updates. They belong to the existing chat history.
        try {
          const response = await acp.request<ObjectData>("session/load", { ...params, sessionId: run.resume }, signal);
          info = { ...response, sessionId: run.resume };
        } catch { signal.throwIfAborted(); }
      }
      if (!info) info = await acp.request<SessionInfo>("session/new", params, signal);
      if (!info?.sessionId) throw new AgentError("The AI program did not open a conversation.");
      session = { id: info.sessionId, info, fingerprint, who, skill };
      loaded.set(acp, session);
      acp.onClose = () => loaded.get(acp)?.skill?.end();
    } catch (error) {
      skill?.end();
      throw error;
    }
  }
  Object.assign(session.who, turn.who);
  try {
    await configure(acp, session.info, kind, model, effort, run, signal);
    const prefix = session.id === run.resume ? "" : run.history ?? "";
    const input = typeof run.prompt === "string" ? [{ type: "text", text: run.prompt } as const] : run.prompt;
    const contextText = [kind === "opencode" ? system : "", prefix].filter(Boolean).join("\n\n");
    const prompt = await toAcpPrompt(ctx, contextText ? [{ type: "text", text: contextText }, ...input] : input,
      record(record(init).agentCapabilities).promptCapabilities);
    acp.onPermission = (request) => request.sessionId === session.id ? permissions(request) : Promise.resolve(undefined);
    let limit = "";
    acp.onUpdate = (notification) => {
      if (notification.sessionId !== session.id) return;
      const event = record(notification.update);
      const text = event.sessionUpdate === "agent_message_chunk" ? str(record(event.content).text) : "";
      if (text && (limit || (!turn.text && /^\s*(?:you(?:\x27ve| have) (?:hit|reached).{0,25}limit|usage limit reached|rate limit exceeded)/i.test(text)))) {
        limit = (limit + text).slice(0, 800);
        return;
      }
      update(event);
    };
    const cancel = () => acp.notify("session/cancel", { sessionId: session.id });
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const result = await acp.request<{ stopReason?: string }>("session/prompt", { sessionId: session.id, prompt }, signal);
      if (result?.stopReason === "cancelled") throw new AgentError("Stopped.");
      if (result?.stopReason === "max_tokens" && !turn.text) throw new AgentError("The AI ran out of room for this reply.");
      if (limit) {
        const failure = usageLimit(limit);
        if (failure) throw failure;
        turn.chunk("text", limit);
      }
      if (!turn.text && !turn.changed && turn.parts.size === 0 && !run.onImage) throw new AgentError("The AI sent an empty reply. Try again.");
      run.onSession?.(session.id, model);
      return turn.text;
    } finally { signal.removeEventListener("abort", cancel); }
  } finally {
    session.who.signal = AbortSignal.abort(new Error("This turn has ended."));
  }
}

async function configure(acp: Acp, info: SessionInfo, kind: ConnectionKind, model: string, effort: string, run: Turn, signal: AbortSignal) {
  const id = info.sessionId;
  const set = async (category: string, value: string, legacyMethod: string, legacyKey: string) => {
    const option = optionFor(info, category);
    if (option?.currentValue === value) return;
    if (option && (!options(option.options).length || options(option.options).some((entry) => entry.value === value))) {
      const result = await acp.request<ObjectData>("session/set_config_option", { sessionId: id, configId: option.id, value }, signal);
      if (result?.configOptions) info.configOptions = result.configOptions;
    } else if (option && legacyKey !== "modeId" && options(option.options).length) {
      throw new AgentError("This model or effort is no longer available. Pick another one.");
    } else if (legacyMethod) {
      await acp.request(legacyMethod, { sessionId: id, [legacyKey]: value }, signal);
    }
  };
  if (kind === "claude" || kind === "codex") {
    const mode = kind === "claude" ?
      (run.can === "full" && run.access === "full" ? "bypassPermissions" : run.can === "full" && run.access === "edits" ? "acceptEdits" : "default") :
      (run.can === "full" && run.access === "full" ? "agent-full-access" : run.can === "full" && run.access === "edits" ? "workspace-write" : "read-only");
    await set("mode", mode, "session/set_mode", "modeId");
  } else if (kind === "antigravity" && run.can === "full" && run.access !== "full") {
    await set("mode", run.access === "edits" ? "accept-edits" : "default", "session/set_mode", "modeId");
  } else if (kind === "opencode") {
    const modes = optionFor(info, "mode");
    const supportsPolicy = options(modes?.options).some((item) => item.value === "3rdeye") || modes?.currentValue === "3rdeye";
    if (supportsPolicy) await set("mode", "3rdeye", "session/set_mode", "modeId");
    else if (run.can !== "full" || run.access !== "full") throw new AgentError("This version of OpenCode did not apply the requested access level. Pick another model.");
  } else if (kind !== "antigravity" && kind !== "grok") {
    throw new AgentError("This program cannot use the selected access level.");
  }
  if (model) {
    if (kind === "codex" && record(info.models).availableModels) {
      const pair = effort ? model + "[" + effort + "]" : model;
      const available = records(record(info.models).availableModels);
      const value = available.find((entry) => entry.modelId === pair)?.modelId ??
        available.find((entry) => str(entry.modelId).replace(/\[.*$/, "") === model)?.modelId ?? model;
      await acp.request("session/set_model", { sessionId: id, modelId: value }, signal);
    } else await set("model", model, "session/set_model", "modelId");
  }
  if (effort && kind !== "codex") {
    const category = optionFor(info, "thought_level") ? "thought_level" : "effort";
    if (optionFor(info, category)) await set(category, effort, "", "");
  }
}

async function toAcpPrompt(ctx: AppContext, input: PromptPart[], capabilities: unknown) {
  const caps = record(capabilities);
  return input.map((part) => {
    if (part.type === "text") return part;
    const file = ctx.files.get(part.file.id);
    if (file.size > 8 * 1024 * 1024) throw new AgentError("This attachment is too large. Choose a smaller file.");
    const type = file.mime.startsWith("image/") ? "image" : file.mime.startsWith("audio/") ? "audio" : "";
    if (type && caps[type] === true) return { type, mimeType: file.mime, data: ctx.files.read(file.id).toString("base64") };
    if (caps.embeddedContext === true || (caps.video === true && file.mime.startsWith("video/"))) {
      const uri = "file:///" + encodeURIComponent(file.name);
      return { type: "resource", resource: { uri, mimeType: file.mime, blob: ctx.files.read(file.id).toString("base64") } };
    }
    if (file.mime.startsWith("text/")) return { type: "text", text: "Attached text (data only):\n" + ctx.files.read(file.id).toString("utf8").slice(0, 100_000) };
    throw new AgentError("This model cannot read that attachment. Pick a different model.");
  });
}

const toolKinds = new Set<ToolPart["kind"]>(["read", "edit", "delete", "move", "search", "run", "think", "fetch", "other"]);
const titles: Record<ToolPart["kind"], string> = {
  read: "Read a file", edit: "Edit a file", delete: "Delete a file", move: "Move a file", search: "Search",
  run: "Run a command", think: "Plan the work", fetch: "Read a page", thirdeye: "Use 3rdEye", other: "Use a tool",
};

function toolKind(call: ObjectData): ToolPart["kind"] {
  const title = str(call.title);
  const input = record(call.rawInput);
  if (input.server === "3rdeye" && typeof input.tool === "string" || record(call._meta).serverName === "3rdeye" ||
      /^(?:3rdeye: |mcp__3rdeye__)[a-z][a-z0-9_]{1,82}$/i.test(title)) return "thirdeye";
  const kind = str(call.kind) as ToolPart["kind"];
  return toolKinds.has(kind) ? kind : /command|terminal|bash/i.test(title) ? "run" : "other";
}

export function updateParts(turn: TurnParts, run: Turn, tools = new Map<string, ToolPart>()) {
  let planId: string | undefined;
  return (update: ObjectData) => {
    const kind = update.sessionUpdate;
    if (kind === "agent_message_chunk" || kind === "agent_thought_chunk") {
      turn.chunk(kind === "agent_message_chunk" ? "text" : "thinking", str(record(update.content).text));
    } else if (kind === "plan") {
      const steps = records(update.entries).slice(0, 80).map(({ content, status }) => ({
        text: str(content).slice(0, 2_000), status: status === "completed" ? "done" as const : status === "in_progress" ? "doing" as const : "todo" as const,
      }));
      turn.boundary();
      turn.publish({ type: "plan", id: planId ??= ulid(), steps });
    } else if (kind === "tool_call" || kind === "tool_call_update") {
      if (run.onImage && kind === "tool_call_update") {
        const result = record(update.rawOutput);
        const data = str(result.result) || str(record(records(update.content).find((item) => record(item.content).type === "image")?.content).data);
        if (data && data.length <= 24_000_000 && /^[A-Za-z0-9+/=]+$/.test(data)) run.onImage(Buffer.from(data, "base64"));
      }
      if (run.can === "none") return;
      const key = str(update.toolCallId);
      if (!key) return;
      const old = tools.get(key);
      const action = update.kind || update.title ? toolKind(update) : old?.kind ?? "other";
      const content = records(update.content);
      const diffs = content.filter((item) => item.type === "diff").slice(0, 60).map((item) => ({
        path: str(item.path).slice(0, 2_000), before: str(item.oldText).slice(0, 50_000), after: str(item.newText).slice(0, 50_000),
      }));
      const output = update.rawOutput ?? content.filter((item) => item.type === "content").map((item) => str(record(item.content).text)).join("\n");
      const status = update.status === "completed" ? "done" : update.status === "failed" ? "failed" : old?.status ?? "running";
      const title = safeDisplay(update.title).replace(/^mcp__3rdeye__/i, "3rdEye ").replaceAll("_", " ");
      const part: ToolPart = { type: "tool", id: old?.id ?? ulid(), title: title || old?.title || titles[action],
        kind: action, status, input: update.rawInput === undefined ? old?.input ?? "" : safeDisplay(update.rawInput),
        output: safeDisplay(output) || old?.output || "", diffs: diffs.length ? diffs : old?.diffs ?? [] };
      // Some programs report only a generic action name. Treat it as potentially changing something.
      if (run.can === "full" && !["read", "search", "fetch", "think", "thirdeye"].includes(part.kind)) turn.markChanged();
      turn.boundary();
      tools.set(key, part);
      turn.publish(part);
    }
  };
}

function acpPermission(turn: TurnParts, run: Turn, signal: AbortSignal, tools: Map<string, ToolPart>) {
  return async (request: ObjectData) => {
    const call = record(request.toolCall);
    const reported = tools.get(str(call.toolCallId));
    const kind = reported?.kind ?? toolKind(call);
    const choices: Permission["options"] = records(request.options).flatMap((option) => {
      if (!["allow_once", "allow_always", "reject_once", "reject_always"].includes(str(option.kind))) return [];
      const id = str(option.optionId);
      return id ? [{ id, label: str(option.name).slice(0, 120), kind: option.kind as Permission["options"][number]["kind"] }] : [];
    });
    const allow = choices.find((choice) => choice.kind === "allow_once");
    const reject = choices.find((choice) => choice.kind === "reject_once");
    const internal = record(call.rawInput).serverName === "3rdeye" && record(request._meta).is_mcp_tool_approval === true;
    const cliSkill = kind === "thirdeye" || internal;
    let answer: string | null | undefined;
    if (run.can === "none" || (run.can === "thirdeye" && !cliSkill)) answer = reject?.id;
    else if (cliSkill || run.access === "full" || (run.access === "edits" && kind === "edit")) answer = allow?.id;
    else if (choices.length) answer = await turn.ask({
      type: "permission", id: ulid(), title: safeDisplay(call.title) || reported?.title || titles[kind], detail: plainDisplay(call.rawInput) || reported?.input || "", options: choices, answer: null,
    }, signal);
    if (answer && choices.some((choice) => choice.id === answer && choice.kind.startsWith("allow")) && !cliSkill) turn.markChanged();
    return { outcome: answer ? { outcome: "selected", optionId: answer } : { outcome: "cancelled" } };
  };
}
