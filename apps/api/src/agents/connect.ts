import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { applyEdits, modify, parse, type ParseError } from "jsonc-parser";
import type { McpInfo, McpTarget } from "@thirdeye/contract/agents";
import { badRequest, HttpError, notFound } from "../errors.js";
import type { SecretStore } from "../secrets.js";
import { memoryNote } from "./turn.js";
import { commandOutput, ownedPath, program } from "./process.js";
import { native } from "./programs.js";

type Target = { id: McpTarget["id"]; name: string; root: string; file: string; program?: string };
type Backup = { file: string; before: string | null; hash: string };
const key = "3rdeye";
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

export function publicOrigin(requestUrl: string): URL {
  const input = new URL(requestUrl);
  const origin = safeOrigin(process.env.PUBLIC_URL) ?? safeOrigin(input.origin);
  if (!origin) throw badRequest("The app address is invalid.");
  return origin;
}

function safeOrigin(value?: string): URL | undefined {
  const url = value && URL.parse(value);
  if (url && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash && url.pathname === "/") return url;
}

export function localHostName(host: string) {
  return /^(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[?::1?\]?)$/i.test(host);
}

function write(file: string, text: string) {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = path.join(path.dirname(file), ".3rdeye-" + randomUUID());
  try {
    writeFileSync(temp, text, { mode: 0o600, flag: "wx" });
    renameSync(temp, file);
  } finally { rmSync(temp, { force: true }); }
}

function read(file: string) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile() || stat.size > 4 * 1024 * 1024) throw badRequest("The settings file is too large or is not a regular file.");
  return readFileSync(file, "utf8");
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw badRequest("The settings file has an unexpected format.");
  return value as Record<string, unknown>;
}

// Claude Desktop starts a local program. Forward its messages through the same private address.
const desktopBridge = [
  'import {createInterface} from "node:readline";',
  'for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})) {',
  'let call; try { call=JSON.parse(line);',
  'const reply=await fetch(process.argv[1],{method:"POST",redirect:"error",signal:AbortSignal.timeout(180000),',
  'headers:{Authorization:"Bearer "+process.env.THIRDEYE_CONNECTION_SECRET,Accept:"application/json, text/event-stream","Content-Type":"application/json"},body:line});',
  'if(call.id!==undefined){if(!reply.ok)throw Error(); console.log(JSON.stringify(await reply.json()));} else await reply.body?.cancel();',
  '} catch {if(call?.id!==undefined)console.log(JSON.stringify({jsonrpc:"2.0",id:call.id,error:{code:-32000,message:"Could not reach 3rdEye. Check its address and secret."}}));}',
  '}',
].join(" ");

function updated(target: Target, existing: string, url: string, token: string, v1: boolean) {
  const authorization = "Bearer " + token;
  const quote = JSON.stringify;
  if (target.id === "codex") {
    if (/^\s*(?:\[\s*mcp_servers\s*\.\s*["']?3rdeye["']?\s*(?:\.|\])|mcp_servers\s*=|mcp_servers\s*\.\s*["']?3rdeye["']?\s*[.=])/mi.test(existing)) {
      throw new HttpError(409, "Codex already has a 3rdEye connection or uses a shared settings entry. Edit it in Codex.");
    }
    return existing.trimEnd() + (existing.trim() ? "\n\n" : "") +
      "[mcp_servers.3rdeye]\nurl = " + quote(url) + "\nhttp_headers = { Authorization = " + quote(authorization) + " }\n";
  }
  if (target.id === "hermes") {
    const rows = existing.split(/\r?\n/);
    const index = rows.findIndex((row) => /^mcp_servers:\s*(?:\{\s*\}\s*)?(?:#.*)?$/.test(row));
    if (rows.some((row) => /^\s+["']?3rdeye["']?\s*:/.test(row))) throw new HttpError(409, "Hermes already has a 3rdEye connection.");
    if (index === -1 && rows.some((row) => /^mcp_servers\s*:/.test(row))) throw badRequest("Edit the 3rdEye connection in Hermes settings.");
    const entry = ["  3rdeye:", "    url: " + quote(url), "    headers:", "      Authorization: " + quote(authorization)];
    if (index < 0) return existing.trimEnd() + (existing.trim() ? "\n\n" : "") + ["mcp_servers:", ...entry].join("\n") + "\n";
    if (/^mcp_servers:\s*\{/.test(rows[index]!)) rows[index] = rows[index]!.replace(/\{\s*\}\s*/, "");
    rows.splice(index + 1, 0, ...entry);
    return rows.join("\n").trimEnd() + "\n";
  }

  let document: Record<string, unknown>;
  try {
    const errors: ParseError[] = [];
    document = existing.trim() ? object(parse(existing.replace(/^\uFEFF/, ""), errors, { allowTrailingComma: true })) : {};
    if (errors.length) throw new Error();
  } catch { throw badRequest("The settings file could not be read. Use the address and secret to connect from the AI app."); }
  const headers = { Authorization: authorization };
  const folder = target.id === "opencode" ? "mcp" : "mcpServers";
  const top = document[folder] === undefined ? {} : object(document[folder]);
  const nested = target.id === "opencode" && (Object.hasOwn(top, "servers") || !Object.values(top).some((value) => value && typeof value === "object" && "type" in value) && !v1);
  const servers = nested ? top.servers === undefined ? {} : object(top.servers) : top;
  if (Object.hasOwn(servers, key) || (nested && Object.hasOwn(top, key))) throw new HttpError(409, "This app already has a 3rdEye connection. Edit it in that app.");
  const entry = target.id === "claude-desktop" ? {
    command: process.execPath, args: ["--input-type=module", "-e", desktopBridge, "--", url], env: { THIRDEYE_CONNECTION_SECRET: token },
  } : target.id === "opencode" ? { type: "remote", url, headers, oauth: false } :
    target.id === "claude-code" ? { type: "http", url, headers } :
    target.id === "antigravity" ? { serverUrl: url, headers } :
    target.id === "gemini-cli" ? { httpUrl: url, headers } : { url, headers };
  const source = existing.trim() ? existing.replace(/^\uFEFF/, "") : "{}";
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  return applyEdits(source, modify(source, nested ? [folder, "servers", key] : [folder, key], entry,
    { formattingOptions: { insertSpaces: true, tabSize: 2, eol } })).trimEnd() + eol;
}


export class Connections {
  private readonly backupDir: string;
  private readonly targets: Target[];
  private readonly localAppData?: string;

  constructor(dataDir: string, private readonly secrets: SecretStore, private readonly token: string, home = homedir(), env = process.env) {
    this.backupDir = path.resolve(dataDir, "connections");
    this.localAppData = env.LOCALAPPDATA;
    const config = env.XDG_CONFIG_HOME || path.join(home, ".config");
    const claudeDesktop = process.platform === "win32" ? path.join(env.APPDATA || path.join(home, "AppData/Roaming"), "Claude") :
      process.platform === "darwin" ? path.join(home, "Library/Application Support/Claude") : path.join(config, "Claude");
    const target = (id: Target["id"], name: string, root: string, relative: string, program?: string): Target => ({
      id, name, root: path.resolve(root), file: path.resolve(root, relative), program,
    });
    const openCode = env.OPENCODE_CONFIG_DIR || path.join(config, "opencode");
    const openCodeFile = existsSync(path.join(openCode, "opencode.jsonc")) ? "opencode.jsonc" : "opencode.json";
    const antigravity = path.join(home, ".gemini");
    this.targets = [
      target("claude-code", "Claude Code", env.CLAUDE_CONFIG_DIR || home, ".claude.json", "claude"),
      target("codex", "Codex", env.CODEX_HOME || path.join(home, ".codex"), "config.toml", "codex"),
      target("claude-desktop", "Claude Desktop", claudeDesktop, "claude_desktop_config.json"),
      target("cursor", "Cursor", path.join(home, ".cursor"), "mcp.json", "cursor"),
      target("gemini-cli", "Gemini CLI", path.join(home, ".gemini"), "settings.json", "gemini"),
      target("opencode", "OpenCode", openCode, openCodeFile, "opencode"),
      target("hermes", "Hermes", env.HERMES_HOME || path.join(home, ".hermes"), "config.yaml", "hermes"),
      target("antigravity", "Antigravity", antigravity,
        existsSync(path.join(antigravity, "antigravity/mcp_config.json")) && !existsSync(path.join(antigravity, "config/mcp_config.json"))
          ? "antigravity/mcp_config.json" : "config/mcp_config.json", "agy"),
    ];
  }

  info(origin: URL): McpInfo {
    const url = new URL("/mcp", origin).href;
    return {
      url, token: this.token,
      targets: this.targets.map((target) => ({
        id: target.id, name: target.name, found: this.found(target),
        connected: existsSync(this.backupFile(target)), where: target.file,
      })),
      commands: [
        { name: "Claude Code command", text: "claude mcp add --scope user --transport http 3rdeye " + JSON.stringify(url) + " --header " + JSON.stringify("Authorization: Bearer " + this.token) },
        { name: "Note for your AI app’s instructions", text: memoryNote },
      ],
    };
  }

  async change(id: string, origin: URL, connect: boolean) {
    const target = this.targets.find((item) => item.id === id);
    if (!target) throw notFound("AI app");
    const openCode = target.id === "opencode" && connect ? native("opencode") : undefined;
    const v1 = openCode ? await commandOutput({ file: openCode, args: ["--version"] }, AbortSignal.timeout(3_000)).then((result) => /^1\./.test(result.text.trim()), () => false) : false;
    const backupFile = this.backupFile(target);
    const sealed = read(backupFile);
    if (connect && sealed) return this.info(origin);
    if (!connect && !sealed) return this.info(origin);
    if (connect && !this.found(target)) throw notFound(target.name);
    mkdirSync(target.root, { recursive: true, mode: 0o700 });
    if (!ownedPath(target.root, target.file)) throw badRequest("The settings file is outside this app’s folder.");
    const original = read(target.file);
    const binding = "connected-app:" + id;
    if (sealed) {
      let backup: Backup;
      try { backup = JSON.parse(this.secrets.open(sealed, binding)) as Backup; }
      catch { throw badRequest("The saved backup could not be opened."); }
      if (backup.file !== target.file || (original !== null && hash(original) !== backup.hash)) {
        throw new HttpError(409, "The settings file changed after you connected. Remove 3rdEye in the AI app to keep your other changes.");
      }
      if (original !== null) {
        if (backup.before === null) rmSync(target.file);
        else write(target.file, backup.before);
      }
      rmSync(backupFile);
    } else {
      const next = updated(target, original ?? "", new URL("/mcp", origin).href, this.token, v1);
      const backup: Backup = { file: target.file, before: original, hash: hash(next) };
      write(backupFile, this.secrets.seal(JSON.stringify(backup), binding));
      try { write(target.file, next); }
      catch (error) { rmSync(backupFile, { force: true }); throw error; }
    }
    return this.info(origin);
  }

  private found(target: Target) {
    if (existsSync(target.file) || (target.program && program(target.program))) return true;
    if ((target.id === "codex" || target.id === "opencode" || target.id === "antigravity") && native(target.id)) return true;
    if (process.platform === "win32" && target.id === "antigravity" && this.localAppData && existsSync(path.join(this.localAppData, "Programs/antigravity/Antigravity.exe"))) return true;
    return target.id !== "claude-code" && target.id !== "gemini-cli" && target.id !== "antigravity" && existsSync(target.root);
  }

  private backupFile(target: Target) { return path.join(this.backupDir, target.id + ".sealed"); }
}
