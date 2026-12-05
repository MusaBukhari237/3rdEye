/**
 * Chats that other AI apps keep on this computer. Only ever read, and only when a tool has the owner's permission for it.
 * Every reader turns its app's own format into the same few facts; a format that changed gives nothing instead of an error.
 */
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import type { Db } from "../db/index.js";
import { DesktopChats, MAX_MESSAGE_CHARS, MAX_SNAPSHOT_BYTES, MAX_SNAPSHOT_CHATS, MAX_SNAPSHOT_MESSAGES, type DesktopSnapshot } from "./desktop.js";
import { cleanChatText as clean } from "./redact.js";

export interface AiChat {
  /** "codex:<its id>" */
  id: string;
  app: string;
  title: string;
  /** Name of the folder it worked in. */
  project: string;
  /** Present for chats shared by another computer. */
  computer?: string;
  /** Last time something happened. */
  at: string;
  /** The app knows the owner hasn't looked since. null = it doesn't keep that. */
  unread: boolean | null;
}
export interface AiMessage { role: "you" | "ai"; text: string; at: string }
export interface AiApp { id: string; name: string; logo: string; found: boolean; chats: number }

interface Found extends AiChat { messages(): AiMessage[] }
interface Reader { id: string; name: string; logo: string; list(since: number): Found[] }

/** The end of a transcript is enough to know where it stands. Long results of commands sit in between, so it looks further back when it has to. */
const TAILS = [400_000, 2_000_000, 8_000_000];
const ENOUGH = 5;
const MAX_MESSAGES = 14;
const when = (value: unknown) => {
  const time = typeof value === "number" ? value * (value < 1e11 ? 1000 : 1) : Date.parse(String(value));
  return Number.isFinite(time) ? time : 0;
};
const iso = (time: number) => new Date(time).toISOString();
const folder = (cwd: unknown) => (typeof cwd === "string" && cwd ? path.win32.basename(cwd.replace(/[\\/]+$/, "")) : "");

function query<T>(file: string, read: (db: Database.Database) => T): T | undefined {
  if (!existsSync(file)) return undefined;
  let db: Database.Database | undefined;
  try {
    db = new Database(file, { readonly: true, fileMustExist: true, timeout: 200 });
    return read(db);
  } catch {
    return undefined;
  } finally {
    db?.close();
  }
}
function tailLines(file: string, tail: number): unknown[] {
  let fd: number | undefined;
  try {
    fd = openSync(file, "r");
    const { size } = fstatSync(fd);
    const length = Math.min(size, tail);
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, size - length);
    const lines = buffer.toString("utf8").split("\n");
    if (length < size) lines.shift();
    return lines.flatMap((line) => {
      try { return line ? [JSON.parse(line) as unknown] : []; } catch { return []; }
    });
  } catch {
    return [];
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
function headLines(file: string, length: number): unknown[] {
  let fd: number | undefined;
  try {
    fd = openSync(file, "r");
    const buffer = Buffer.alloc(Math.min(fstatSync(fd).size, length));
    readSync(fd, buffer, 0, buffer.length, 0);
    return buffer.toString("utf8").split("\n").flatMap((line) => {
      try { return line ? [JSON.parse(line) as unknown] : []; } catch { return []; }
    });
  } catch {
    return [];
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
const textOf = (content: unknown): string =>
  typeof content === "string" ? content
    : Array.isArray(content) ? content.flatMap((part: { type?: string; text?: unknown }) => (/text$/.test(part?.type ?? "") && typeof part.text === "string" ? [part.text] : [])).join("\n") : "";
/** Programs put their own notes in the owner's place. Those aren't something the owner said. */
const spoken = (text: string) => !/^\s*(?:<(?:system-reminder|environment_context|user_instructions|permissions|command-|local-command|turn_aborted|task-notification|INSTRUCTIONS)|# AGENTS\.md|Caveat:|\[Request interrupted|This session is being continued)/i.test(text);
/** Answers come in pieces, between steps. One turn becomes one message. */
function collect(items: AiMessage[]): AiMessage[] {
  const out: AiMessage[] = [];
  for (const item of items) {
    const text = clean(item.text, 12_000);
    if (!text || (item.role === "you" && !spoken(text))) continue;
    const last = out.at(-1);
    if (last?.role === item.role && item.role === "ai") Object.assign(last, { text: `${last.text}\n\n${text}`.slice(-12_000), at: item.at });
    else out.push({ ...item, text });
  }
  return out.slice(-MAX_MESSAGES);
}

function readTail(file: string, read: (rows: Record<string, any>[]) => AiMessage[]): AiMessage[] {
  let out: AiMessage[] = [];
  for (const tail of TAILS) {
    out = collect(read(tailLines(file, tail) as Record<string, any>[]));
    if (out.length >= ENOUGH || stats(file).size <= tail) break;
  }
  return out;
}

const claudeMessages = (file: string) => readTail(file, (rows) => rows.flatMap((row) =>
  (row.type === "user" || row.type === "assistant") && !row.isSidechain && !row.isMeta
    ? [{ role: row.type === "user" ? "you" as const : "ai" as const, text: textOf(row.message?.content), at: String(row.timestamp ?? "") }] : []));

/** Names of chats don't change when the file doesn't. */
const known = new Map<string, { at: number; size: number; value: { title: string; project: string } | null }>();
function claudeHead(file: string) {
  const { at, size } = stats(file);
  const before = known.get(file);
  if (before?.at === at && before.size === size) return before.value;
  const rows = [...headLines(file, 60_000), ...(size > 60_000 ? tailLines(file, 60_000) : [])] as Record<string, any>[];
  const first = rows.find((row) => row.entrypoint || row.cwd);
  const title = [...rows].reverse().find((row) => row.customTitle || row.aiTitle || row.summary);
  const said = rows.find((row) => row.type === "user" && textOf(row.message?.content).trim() && spoken(textOf(row.message?.content)));
  // Started by another program, such as T3 Code or 3rdEye. Those keep their own list.
  const value = /^sdk/.test(String(first?.entrypoint ?? "")) || !said ? null
    : { title: clean(String(title?.customTitle ?? title?.aiTitle ?? title?.summary ?? textOf(said.message?.content)), 120) || "Untitled chat", project: folder(first?.cwd) };
  known.set(file, { at, size, value });
  return value;
}

/** Claude Code in the terminal keeps one file for each chat. The desktop app adds names, and when they were last looked at. */
function claude(home: string, appData: string, local: string): Reader {
  return {
    id: "claude-code", name: "Claude Code", logo: "claude",
    list(since) {
      const files = new Map<string, string>();
      for (const root of [path.join(home, ".claude", "projects")]) {
        for (const project of dirs(root)) for (const name of names(path.join(root, project))) {
          if (name.endsWith(".jsonl")) files.set(name.slice(0, -6), path.join(root, project, name));
        }
      }
      const seen = new Set<string>();
      const out: Found[] = [];
      const packages = dirs(path.join(local, "Packages")).filter((name) => /^Claude_/.test(name)).map((name) => path.join(local, "Packages", name, "LocalCache", "Roaming", "Claude"));
      for (const root of [path.join(appData, "Claude"), ...packages]) for (const file of walk(path.join(root, "claude-code-sessions"), 5, ".json")) {
        let row: Record<string, any>;
        try {
          if (statSync(file).size > 4_000_000) continue;
          row = JSON.parse(readFileSync(file, "utf8"));
        } catch { continue; }
        const id = String(row.cliSessionId ?? row.lastAssistantCliSessionId ?? "");
        const transcript = files.get(id);
        if (!id || !transcript) continue;
        // Also when it is put away: then its file shouldn't come back below.
        seen.add(id);
        const at = when(row.lastActivityAt);
        if (row.isArchived || at < since) continue;
        out.push({ id: `claude-code:${id}`, app: "claude-code", title: clean(String(row.title ?? ""), 160) || "Untitled chat", project: folder(row.originCwd ?? row.cwd), at: iso(at),
          unread: row.lastFocusedAt ? at > when(row.lastFocusedAt) + 2_000 : null, messages: () => claudeMessages(transcript) });
      }
      for (const [id, file] of files) {
        if (seen.has(id)) continue;
        const { at } = stats(file);
        const head = at < since ? null : claudeHead(file);
        if (head) out.push({ id: `claude-code:${id}`, app: "claude-code", ...head, at: iso(at), unread: null, messages: () => claudeMessages(file) });
      }
      return out;
    },
  };
}

function codex(home: string): Reader {
  return {
    id: "codex", name: "Codex", logo: "openai",
    list(since) {
      const root = path.join(home, ".codex");
      const state = names(root).filter((name) => /^state_\d+\.sqlite$/.test(name)).sort().at(-1);
      return (state && query(path.join(root, state), (db) => {
        const receipts = new Map<string, unknown>();
        try { for (const row of db.prepare("SELECT thread_id, first_unread_turn AS turn FROM thread_read_receipts").all() as { thread_id: string; turn: unknown }[]) receipts.set(row.thread_id, row.turn); } catch { /* Older versions. */ }
        return (db.prepare("SELECT * FROM threads WHERE archived = 0 AND updated_at >= ? ORDER BY updated_at DESC LIMIT 400").all(Math.floor(since / 1000)) as Record<string, any>[])
          .filter((row) => !String(row.source).startsWith("{") && row.rollout_path && !/t3|thirdeye|3rdeye/i.test(String(row.originator ?? "")))
          .map((row): Found => ({
            id: `codex:${row.id}`, app: "codex", title: clean(String(row.name || row.title || row.first_user_message || ""), 160) || "Untitled chat", project: folder(row.cwd), at: iso(when(row.updated_at)),
            unread: receipts.has(row.id) ? receipts.get(row.id) !== null : null,
            messages: () => readTail(String(row.rollout_path).replace(/^\\\\\?\\/, ""), (rows) => rows.flatMap((line) =>
              line.type === "response_item" && line.payload?.type === "message" && ["user", "assistant"].includes(line.payload.role)
                ? [{ role: line.payload.role === "user" ? "you" as const : "ai" as const, text: textOf(line.payload.content), at: String(line.timestamp ?? "") }] : [])),
          }));
      })) || [];
    },
  };
}

function t3(home: string): Reader {
  const file = path.join(home, ".t3", "userdata", "statev2.sqlite");
  return {
    id: "t3-code", name: "T3 Code", logo: "t3code",
    list: (since) => query(file, (db) => (db.prepare(`SELECT t.thread_id AS id, t.payload_json AS data FROM orchestration_v2_projection_threads t
        WHERE t.archived_at IS NULL AND t.deleted_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_subagents s WHERE s.child_thread_id = t.thread_id)
        ORDER BY t.updated_at DESC LIMIT 300`).all() as { id: string; data: string }[]).flatMap(({ id, data }): Found[] => {
      const row = JSON.parse(data) as Record<string, any>;
      const at = when(row.updatedAt);
      const settled = row.settledAt && when(row.settledAt) >= when(row.unsettledAt ?? 0);
      if (at < since || settled || row.archivedAt || row.deletedAt || row.parentThreadId) return [];
      return [{
        id: `t3-code:${id}`, app: "t3-code", title: clean(String(row.title ?? ""), 160) || "Untitled chat", project: folder(row.worktreePath ?? row.cwd), at: iso(at),
        unread: row.lastVisitedAt ? at > when(row.lastVisitedAt) : null,
        messages: () => query(file, (again) => collect((again.prepare("SELECT payload_json AS data FROM orchestration_v2_projection_messages WHERE thread_id = ? AND role IN ('user','assistant') AND streaming = 0 ORDER BY updated_at DESC LIMIT 60")
          .all(id) as { data: string }[]).reverse().map(({ data }) => {
          const message = JSON.parse(data) as Record<string, any>;
          return { role: message.role === "user" ? "you" as const : "ai" as const, text: String(message.text ?? ""), at: String(message.createdAt ?? message.updatedAt ?? "") };
        }))) ?? [],
      }];
    })) ?? [],
  };
}

/** Our own, so one page shows them all. */
function own(db: Db): Reader {
  return {
    id: "thirdeye", name: "3rdEye", logo: "3rdeye",
    list: (since) => (db.prepare("SELECT id, title, updated, unread FROM chats WHERE archived = 0 AND updated >= ? AND origin IN ('chat','page') ORDER BY updated DESC LIMIT 200").all(iso(since)) as { id: string; title: string; updated: string; unread: number }[])
      .map((row): Found => ({
        id: `thirdeye:${row.id}`, app: "thirdeye", title: row.title || "Untitled chat", project: "", at: row.updated, unread: row.unread === 1,
        messages: () => collect((db.prepare("SELECT role, at, parts FROM chat_messages WHERE chat_id = ? ORDER BY seq DESC LIMIT 20").all(row.id) as { role: string; at: string; parts: string }[]).reverse()
          .map((message) => ({ role: message.role === "user" ? "you" as const : "ai" as const, text: textOf(JSON.parse(message.parts)), at: message.at }))),
      })),
  };
}

const names = (dir: string) => { try { return readdirSync(dir); } catch { return []; } };
const dirs = (dir: string) => { try { return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name); } catch { return []; } };
const stats = (file: string) => { try { const { mtimeMs, size } = statSync(file); return { at: mtimeMs, size }; } catch { return { at: 0, size: 0 }; } };
function* walk(root: string, depth: number, extension: string): Generator<string> {
  for (const name of names(root).filter((name) => name.endsWith(extension))) yield path.join(root, name);
  if (depth) for (const name of dirs(root)) yield* walk(path.join(root, name), depth - 1, extension);
}

interface Places { home?: string; appData?: string; local?: string }

function externalReaders(places: Places) {
  const home = places.home ?? homedir();
  const appData = places.appData ?? process.env.APPDATA ?? path.join(home, process.platform === "darwin" ? "Library/Application Support" : ".config");
  const local = places.local ?? process.env.LOCALAPPDATA ?? path.join(home, ".local", "share");
  return [claude(home, appData, local), codex(home), t3(home)];
}

function read(reader: Reader, since: number): Found[] {
  try { return reader.list(since); } catch { return []; }
}

/** Used by the Windows app before uploading. These are the same readers used on the server. */
export function desktopSnapshot(computer: string, places: Places = {}): DesktopSnapshot {
  const since = Date.now() - 90 * 86_400_000;
  const name = clean(computer, 100) || "Windows PC";
  const snapshot: DesktopSnapshot = { computer: name, chats: [] };
  let bytes = Buffer.byteLength(JSON.stringify(snapshot));
  const found = externalReaders(places).flatMap((reader) => read(reader, since))
    .sort((a, b) => b.at.localeCompare(a.at)).slice(0, MAX_SNAPSHOT_CHATS);
  for (const { messages: readMessages, ...chat } of found) {
    if (!/^(claude-code|codex|t3-code):[\w.-]{1,160}$/.test(chat.id)) continue;
    let messages: AiMessage[] = [];
    try {
      messages = readMessages().slice(-MAX_SNAPSHOT_MESSAGES).map((message) => ({
        role: message.role,
        at: when(message.at) ? iso(when(message.at)) : "",
        text: clean(message.text, MAX_MESSAGE_CHARS),
      })).filter((message) => message.text);
    } catch { /* The chat may have changed while it was being read. */ }
    const item = {
      id: chat.id, app: chat.app as DesktopSnapshot["chats"][number]["app"],
      title: clean(chat.title, 160), project: clean(chat.project, 160), at: chat.at, unread: chat.unread, messages,
    };
    bytes += Buffer.byteLength(JSON.stringify(item)) + 1;
    if (bytes > MAX_SNAPSHOT_BYTES) break;
    snapshot.chats.push(item);
  }
  return snapshot;
}

export class AiChats {
  private readonly readers: Reader[];
  private readonly shared?: DesktopChats;

  constructor(db: Db, places: Places = {}) {
    this.readers = [...externalReaders(places), own(db)];
    if (db.name && db.name !== ":memory:") this.shared = new DesktopChats(path.dirname(db.name));
  }

  /** `days` back. Newest first, without what was said. */
  list(days: number, apps?: string[]): { apps: AiApp[]; chats: AiChat[] } {
    const since = Date.now() - Math.max(1, Math.min(days, 365)) * 86_400_000;
    const remote = this.shared?.list(since) ?? [];
    const found = this.readers.map((reader) => {
      const local = read(reader, since).map(({ messages: _messages, ...chat }) => chat);
      const chats = [...local, ...remote.filter((chat) => chat.app === reader.id)];
      return { reader, chats };
    });
    return {
      apps: found.map(({ reader, chats }) => ({ id: reader.id, name: reader.name, logo: reader.logo, found: chats.length > 0, chats: chats.length })),
      chats: found.filter(({ reader }) => !apps || apps.includes(reader.id)).flatMap(({ chats }) => chats).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 400),
    };
  }

  messages(id: string): { chat: AiChat; messages: AiMessage[] } | null {
    if (id.includes(":desktop:")) return this.shared?.messages(id) ?? null;
    const reader = this.readers.find((item) => id.startsWith(`${item.id}:`));
    const found = reader && read(reader, Date.now() - 366 * 86_400_000).find((item) => item.id === id);
    if (!found) return null;
    const { messages, ...chat } = found;
    return { chat, messages: messages() };
  }

}
