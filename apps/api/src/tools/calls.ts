import { MODEL_ROLES } from "@thirdeye/contract/agents";
import type { ToolPermission } from "@thirdeye/contract/tools";
import { z } from "zod";
import type { AppContext, PromptPart, Who } from "../context.js";
import { badRequest, HttpError } from "../errors.js";
import { validate } from "../http/util.js";
import { fileId, memoryQuery, notePath, thumb, todoCreate, todoPatch, todoStatus } from "../schemas.js";
import { fetchPage } from "../web/web.js";
import { getSettings, ownerName } from "../repo/settings.js";
import { probeSite } from "./probe.js";
import { importUpload, uploadName } from "./uploads.js";
import { KEY, TOOL_ID, type ToolRow } from "./records.js";
import type { ToolHost } from "./host.js";
import type { ToolAuthority } from "./process.js";

const key = z.string().regex(KEY);
export const toolID = z.string().max(48).regex(TOOL_ID);
export const methodName = z.string().regex(/^[a-zA-Z][\w.-]{0,63}$/);
const text = (max: number) => z.string().max(max);
const localHref = z.string().max(2048).regex(/^\/(?![\/\\])[^\x00-\x20\\]*$/);
const ref = z.union([fileId, z.object({ id: fileId }).transform(({ id }) => id)]);
const refs = z.array(ref).max(12).default([]);
const obj = z.record(z.string(), z.unknown());
const settings = z.record(key, z.union([text(8192), z.boolean(), z.number()]));
const skillName = z.string().regex(/^[a-z][a-z0-9_]{0,47}$/);
export const schemaShape = z.object({
  about: text(2000).min(1), input: obj.default({}), writes: z.boolean(), risky: z.boolean().optional(),
});
export const heartbeatStep = z.object({
  kind: z.enum(["start", "read", "think", "call", "found", "change", "skip", "problem", "end"]),
  title: text(160), detail: text(1000).optional(),
});
export const heartbeatResult = z.object({
  summary: text(8000), data: z.json().optional(),
  findings: z.array(z.object({ title: text(180), detail: text(1000), url: localHref.optional(),
    thumb: thumb.optional(), todo_id: fileId.optional() })).max(40).optional(),
});
export const requirePermission = (permissions: ToolPermission[], permission: ToolPermission) => {
  if (!permissions.includes(permission)) throw new HttpError(403, `This tool does not have permission to use ${permission.replace(":", " ")}.`);
};
const allow = (params: unknown) => validate(z.array(z.unknown()).max(4), params ?? []);
const fromAI = (value: unknown) => z.fromJSONSchema(validate(obj, value) as Parameters<typeof z.fromJSONSchema>[0]);

function mailFlagArguments(slug: string, raw: unknown) {
  const input = obj.safeParse(raw);
  if (!input.success) return false;
  if (slug === "OUTLOOK_UPDATE_EMAIL") {
    return Object.keys(input.data).every((key) => ["message_id", "is_read"].includes(key)) &&
      typeof input.data.message_id === "string" && typeof input.data.is_read === "boolean";
  }
  if (slug !== "GMAIL_ADD_LABEL_TO_EMAIL" && slug !== "GMAIL_MODIFY_MESSAGE") return false;
  const data = input.data;
  return Object.keys(data).every((key) => ["user_id", "message_id", "add_label_ids", "remove_label_ids"].includes(key))
    && typeof data.message_id === "string" && data.user_id === "me"
    && [data.add_label_ids, data.remove_label_ids].every((labels) => Array.isArray(labels) && labels.every((label) => label === "UNREAD"));
}

export async function toolCall(host: ToolHost, ctx: AppContext, row: ToolRow, method: string, params: unknown, signal: AbortSignal, worker: boolean, authority?: ToolAuthority) {
  signal.throwIfAborted();
  const { id } = row;
  const manifest = host.records.manifest(row);
  const who: Who = { actor: `tool:${id}`, signal, policy: authority?.policy, readOnly: authority?.readOnly };
  const origin = (candidate?: { label: string; url: string } | null) => {
    const href = localHref.safeParse(candidate?.url);
    const base = `/tool/${id}`;
    return {
      label: candidate?.label || manifest.name,
      url: href.success && new URL(href.data, "http://localhost").pathname === base ? href.data : base,
      tool_id: id,
    };
  };
  const need = (permission: ToolPermission) => requirePermission(manifest.permissions, permission);
  const [first, second, third] = allow(params);
  const skill = async (name: string, input: unknown) => {
    const found = ctx.skills.list().find((candidate) => candidate.name === name);
    if (!found) throw new HttpError(503, "That part of 3rdEye is still getting ready. Try again.");
    return found.run(validate(z.object(found.input), input), who);
  };
  const items = async (name: string, input: unknown) => (await skill(name, input) as { items: unknown[] }).items;
  const file = (value: unknown) => ctx.files.get(validate(ref, value));
  const files = (value: unknown) => validate(refs, value).map((id) => ctx.files.get(id));
  const availableAgents = () => {
    if (!ctx.agents) throw new HttpError(503, "Your AI accounts are still getting ready. Try again.");
    return ctx.agents;
  };

  const action = method.replace(/^tool\./, "");
  if (who.readOnly && ["todos.add", "todos.update", "memory.write", "memory.append", "captures.add", "files.upload", "ai.draw", "chat.open", "apps.connect"].includes(action)) {
    throw new HttpError(403, "This heartbeat can look and report. Turn on automatic changes to let it make changes.");
  }
  switch (action) {
    case "environment": {
      if (!worker) break;
      const prefs = getSettings(ctx.db);
      return { timezone: prefs.timezone, owner: ownerName(prefs), language: prefs.language ?? "en" };
    }
    case "todos.list":
      need("todos:read");
      return items("todo_list", validate(z.object({ status: todoStatus.optional(), q: text(200).optional() }), first ?? {}));
    case "todos.add": {
      need("todos:write");
      const input = validate(todoCreate, first);
      return skill("todo_add", { ...input, origin: origin(input.origin) });
    }
    case "todos.update": {
      need("todos:write");
      const input = validate(todoPatch, second);
      return skill("todo_update", { ...input, id: validate(fileId, first),
        ...(input.origin ? { origin: origin(input.origin) } : {}) });
    }
    case "apps.list": {
      need("apps");
      if (!ctx.apps) throw new HttpError(503, "Apps are still getting ready. Try again.");
      // Worker IPC serializes an omitted optional argument in an array as null.
      if (first != null) await ctx.apps.check(validate(z.uuid(), first));
      return ctx.apps.state().links.filter((link) => link.on).map(({ id, type, name, status, inside, account, logo }) =>
        ({ id, type, name, status, inside, account, logo }));
    }
    case "apps.find":
      need("apps");
      if (!ctx.apps) throw new HttpError(503, "Apps are still getting ready. Try again.");
      return ctx.apps.find(validate(text(300), first));
    case "apps.use": {
      need("apps");
      if (!ctx.apps) throw new HttpError(503, "Apps are still getting ready. Try again.");
      const app = validate(z.uuid(), first);
      const action = validate(text(256).min(1), second);
      const input = validate(obj, third ?? {});
      const mailFlags = authority?.mailPage && (
        mailFlagArguments(action, input) ||
        (/^(?:MARK_(?:MESSAGE|EMAIL)_AS_(?:UN)?READ|(?:SET|UPDATE)_(?:MESSAGE|EMAIL)_READ(?:_STATUS)?)$/i.test(action)
          && typeof input.message_id === "string" && Object.keys(input).every((key) => ["message_id", "is_read"].includes(key)))
        || (action === "COMPOSIO_MULTI_EXECUTE_TOOL" && Array.isArray(input.tools) && input.tools.length > 0 && input.tools.length <= 20
          && input.tools.every((item) => item && mailFlagArguments(item.tool_slug, item.arguments)))
      );
      return ctx.apps.useTool(app, action, input, who, authority?.ownerAction === true || !!mailFlags);
    }
    case "apps.connect": {
      need("apps");
      if (!ctx.apps) throw new HttpError(503, "Apps are still getting ready. Try again.");
      if (!authority?.ownerAction && !authority?.linkPage) throw new HttpError(403, "Connect this account from the tool's page.");
      const app = validate(z.uuid(), first);
      const name = validate(z.string().regex(/^[a-z0-9_]{1,64}$/i), second);
      const source = ctx.apps.state().links.find((link) => link.id === app && link.on && link.type === "composio");
      if (!source?.inside.some((item) => item.id.toLowerCase() === name.toLowerCase())) throw badRequest("This account is no longer available in Apps.");
      signal.throwIfAborted();
      const { url } = await ctx.apps.connect(app, name);
      return { sign_in: url };
    }
    case "chats.list": {
      if (!worker) break;
      need("ai-chats");
      const { days, apps } = validate(z.object({ days: z.number().min(1).max(365).default(30), apps: z.array(text(40)).max(20).optional() }), first ?? {});
      return host.aiChats.list(days, apps);
    }
    case "chats.read": {
      if (!worker) break;
      need("ai-chats");
      const found = host.aiChats.messages(validate(text(300).min(1), first));
      // Fits in one message to the tool.
      for (let room = 160_000, i = (found?.messages.length ?? 0) - 1; found && i >= 0; i--) {
        const message = found.messages[i]!;
        message.text = message.text.slice(0, Math.max(0, room));
        room -= message.text.length;
      }
      return found;
    }
    case "memory.search":
      need("memory:read");
      return items("memory_search", { q: validate(memoryQuery, first) });
    case "memory.read":
      need("memory:read");
      return skill("memory_read", { path: validate(notePath, first) });
    case "memory.write":
      need("memory:write");
      return skill("memory_write", { path: validate(notePath, first), content: validate(text(80_000), second) });
    case "memory.append":
      need("memory:write");
      return skill("memory_append", { path: validate(notePath, first), text: validate(text(80_000), second) });
    case "captures.list":
      need("captures:read");
      return items("capture_list", validate(z.object({ status: z.enum(["new", "working", "done", "waiting", "failed", "dismissed"]).optional(), q: text(200).optional() }), first ?? {}));
    case "captures.add":
      need("captures:write");
      return skill("capture_add", first);
    case "ai.ask": {
      need("ai");
      const question = validate(z.object({ role: z.enum(MODEL_ROLES).default("work"), system: text(12_000).optional(),
        text: text(90_000).min(1), json: z.union([obj, z.literal(true)]).optional(), files: refs }), first);
      if (question.role === "image") throw badRequest("Use ai.draw to make a picture.");
      if (question.files.length || ["vision", "voice", "video"].includes(question.role)) need("ai:media");
      if (question.files.length) need("files");
      const prompt: PromptPart[] = [{ type: "text", text: question.text }, ...question.files.map((id) =>
        ({ type: "file" as const, file: ctx.files.get(id) }))];
      const run = { role: question.role, system: question.system, prompt, who, signal, timeoutMs: 105_000 };
      const agents = availableAgents();
      if (question.json) return (await agents.json(run, question.json === true ? z.json() : fromAI(question.json))).value;
      return (await agents.run({ ...run, can: "none" })).text;
    }
    case "ai.hear": {
      if (!worker) break;
      need("ai:media");
      need("files");
      const input = validate(z.object({ file: ref, hint: text(2000).optional() }), first);
      return availableAgents().hear(file(input.file), input.hint, signal);
    }
    case "ai.see": {
      if (!worker) break;
      need("ai:media");
      need("files");
      const input = validate(z.object({ files: refs, text: text(12_000) }), first);
      return availableAgents().see(files(input.files), input.text, signal);
    }
    case "ai.draw": {
      if (!worker) break;
      need("ai:image");
      const input = validate(z.object({ prompt: text(12_000), files: refs, size: z.enum(["3:2", "1:1"]).optional() }), first);
      if (input.files.length) need("files");
      return availableAgents().draw({ ...input, files: files(input.files) }, signal);
    }
    case "storage.get": return host.records.dataGet(id, validate(key, first));
    case "storage.set": return host.records.dataSet(id, validate(key, first), validate(z.json(), second));
    case "storage.delete": return host.records.dataDelete(id, validate(key, first));
    case "storage.list": return host.records.dataList(id, validate(text(128), first ?? ""));
    case "secrets.get":
      if (!worker) break;
      return host.records.dataGet(id, validate(key, first), true);
    case "secrets.set":
      if (!worker) break;
      return host.records.dataSet(id, validate(key, first), validate(text(8192).nullable(), second), true);
    case "settings.get": return host.records.settings(row);
    case "settings.set":
      return host.setSettings(id, validate(settings, typeof first === "string" ? { [first]: second } : first));
    case "files.url": {
      need("files");
      return file(first).url;
    }
    case "files.read": {
      if (!worker) break;
      need("files");
      const info = file(first);
      if (info.size > 245_000) throw badRequest("This file is too large to read in one request.");
      return ctx.files.read(info.id).toString("base64");
    }
    case "files.upload": {
      if (!worker) break;
      need("files");
      const input = validate(z.object({ name: text(200).min(1), mime: text(100), transfer: z.string().regex(uploadName) }), first);
      return importUpload(ctx.files, host.dataDir(id), input, signal);
    }
    case "network.probe":
      if (!worker) break;
      need("network");
      return probeSite(validate(z.url().max(2048), first), signal);
    case "network.fetch": {
      if (!worker) break;
      need("network");
      const url = validate(z.url().max(4096), first);
      validate(z.object({ method: z.literal("GET").optional() }).strict(), second ?? {});
      const response = await fetchPage(url, { maxBytes: 245_000, timeoutMs: 12_000, signal });
      return { status: 200, text: response.body.toString("utf8") };
    }
    case "skills.add":
      if (!worker) break;
      return host.addSkill(id, validate(skillName, first), validate(schemaShape, second));
    case "heartbeat.register":
      if (!worker) break;
      return host.addHeartbeat(id);
    case "status":
      if (!manifest.status) throw badRequest("This tool has no status line in its manifest.");
      return host.setState(id, "status_line", validate(text(160), first));
    case "badge": return host.setState(id, "badge", validate(z.number().int().min(0).max(9999), first));
    case "problem": {
      const problem = validate(text(250), first);
      if (manifest.setup && problem && validate(z.object({ fix: z.literal("setup") }).optional(), second)) host.setState(id, "needs_setup", 1);
      return host.setState(id, "problem", problem);
    }
    case "setupDone":
      host.setState(id, "problem", "");
      return host.setState(id, "needs_setup", 0);
    case "holdNotices": {
      if (!worker || id !== "focus" || (row.source !== "builtin" && !(row.source === "store" && !row.repo))) break;
      need("notify");
      return ctx.notices?.hold?.(validate(z.number().int().min(0).max(180 * 60_000), first));
    }
    case "notify": {
      if (!worker) break;
      need("notify");
      if (!ctx.notices) throw new HttpError(503, "Notices are still getting ready.");
      host.throttleNotice(id);
      const notice = validate(z.object({ title: text(120).min(1), body: text(400).default(""), href: localHref.optional() }), first);
      return ctx.notices.send({ ...notice, kind: "tool", href: notice.href ?? `/tool/${id}` });
    }
    case "chat.open": {
      need("chat");
      if (!ctx.chat) throw new HttpError(503, "Chat is still getting ready.");
      const input = validate(z.object({ text: text(20_000), files: z.array(fileId).max(12).optional(), send: z.boolean().optional() }), first);
      if (input.files?.length) need("files");
      const session = ctx.chat.create({ title: manifest.name, origin: "tool" });
      if (input.send) ctx.chat.send(session.id, { text: input.text, files: input.files, context: { page: `/tool/${id}`, tool_id: id } });
      ctx.live.emit({ type: "go", href: `/chat?s=${encodeURIComponent(session.id)}` });
      return { session_id: session.id };
    }
    case "call": {
      if (!worker) break;
      const target = validate(toolID, first);
      if (target === id) throw badRequest("A tool cannot call its own skill through 3rdEye.");
      return host.callSkill(target, validate(skillName, second), validate(obj, third ?? {}), who, manifest.permissions);
    }
  }
  throw badRequest("This action is not available to the tool.");
}
