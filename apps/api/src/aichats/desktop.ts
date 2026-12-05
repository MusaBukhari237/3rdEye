import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { HttpError } from "../errors.js";
import { readBody, validate } from "../http/util.js";
import type { AiChat, AiMessage } from "./index.js";
import { cleanChatText } from "./redact.js";

export const MAX_SNAPSHOT_BYTES = 1024 * 1024;
export const MAX_SNAPSHOT_CHATS = 100;
export const MAX_SNAPSHOT_MESSAGES = 8;
export const MAX_MESSAGE_CHARS = 1800;
export const DESKTOP_APPS = ["claude-code", "codex", "t3-code"] as const;
const MAX_COMPUTERS = 8;
const RETENTION = 14 * 86_400_000;
const machine = z.uuid();
const date = z.iso.datetime({ offset: true });
const snapshot = z.object({
  computer: z.string().trim().min(1).max(100),
  chats: z.array(z.object({
    id: z.string().regex(/^(claude-code|codex|t3-code):[\w.-]{1,160}$/),
    app: z.enum(DESKTOP_APPS),
    title: z.string().max(160),
    project: z.string().max(160),
    at: date,
    unread: z.boolean().nullable(),
    messages: z.array(z.object({
      role: z.enum(["you", "ai"]), text: z.string().max(MAX_MESSAGE_CHARS), at: z.union([date, z.literal("")]),
    })).max(MAX_SNAPSHOT_MESSAGES),
  }).refine((chat) => chat.id.startsWith(chat.app + ":"), "Use the chat's own app id.")).max(MAX_SNAPSHOT_CHATS),
});

export type DesktopSnapshot = z.output<typeof snapshot>;

function scrub(input: DesktopSnapshot): DesktopSnapshot {
  const seen = new Set<string>();
  return {
    computer: cleanChatText(input.computer, 100) || "Windows PC",
    chats: input.chats.flatMap((chat) => {
      if (seen.has(chat.id)) return [];
      seen.add(chat.id);
      return [{
        ...chat,
        title: cleanChatText(chat.title, 160) || "Untitled chat",
        project: cleanChatText(chat.project, 160),
        messages: chat.messages.map((message) => ({ ...message, text: cleanChatText(message.text, MAX_MESSAGE_CHARS) }))
          .filter((message) => message.text),
      }];
    }),
  };
}

export class DesktopChats {
  private readonly directory: string;

  constructor(dataDir: string) { this.directory = path.join(dataDir, "desktop-ai-chats"); }

  private expire() {
    const now = Date.now();
    let names: string[];
    try { names = readdirSync(this.directory); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return [];
    }
    return names.flatMap((name) => {
      const id = name.slice(0, -5);
      if (!name.endsWith(".json") || !machine.safeParse(id).success) return [];
      const file = path.join(this.directory, name);
      const info = lstatSync(file, { throwIfNoEntry: false });
      if (!info?.isFile() || info.size > MAX_SNAPSHOT_BYTES) return [];
      if (now - info.mtimeMs <= RETENTION) return [{ id, file }];
      rmSync(file, { force: true });
      return [];
    });
  }

  replace(id: string, input: DesktopSnapshot) {
    const client = validate(machine, id);
    const contents = JSON.stringify(scrub(input));
    if (Buffer.byteLength(contents) > MAX_SNAPSHOT_BYTES) throw new HttpError(413, "That list of chats is too large.");
    const sources = this.expire();
    if (sources.length >= MAX_COMPUTERS && !sources.some((source) => source.id === client)) {
      throw new HttpError(409, "Too many computers are sharing AI chats. Turn off sharing on an old computer first.");
    }
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    const temporary = path.join(this.directory, `${randomUUID()}.tmp`);
    try {
      writeFileSync(temporary, contents, { mode: 0o600, flag: "wx" });
      renameSync(temporary, path.join(this.directory, client + ".json"));
    } finally {
      rmSync(temporary, { force: true });
    }
  }

  remove(id: string) { rmSync(path.join(this.directory, validate(machine, id) + ".json"), { force: true }); }

  private read(id: string, file: string) {
    try {
      const parsed = snapshot.parse(JSON.parse(readFileSync(file, "utf8")));
      return parsed.chats.map(({ messages, ...chat }): { chat: AiChat; messages: AiMessage[] } => ({
        chat: { ...chat, id: `${chat.app}:desktop:${id}:${chat.id.slice(chat.app.length + 1)}`, computer: parsed.computer },
        messages,
      }));
    } catch { return []; }
  }

  list(since: number): AiChat[] {
    return this.expire().flatMap(({ id, file }) => this.read(id, file)
      .filter(({ chat }) => Date.parse(chat.at) >= since).map(({ chat }) => chat));
  }

  messages(id: string): { chat: AiChat; messages: AiMessage[] } | null {
    const [, device] = /^[^:]+:desktop:([\w-]+):[\w.-]+$/.exec(id) ?? [];
    if (!device || !machine.safeParse(device).success) return null;
    const source = this.expire().find(({ id }) => id === device);
    return source ? this.read(source.id, source.file).find(({ chat }) => chat.id === id) ?? null : null;
  }
}

export function desktopChatRoutes(ctx: AppContext) {
  const routes = new Hono();
  const desktop = new DesktopChats(ctx.config.dataDir);
  const limit = bodyLimit({ maxSize: MAX_SNAPSHOT_BYTES, onError: (c) => c.json({ error: "That list of chats is too large." }, 413) });
  routes.put("/desktop/ai-chats/:id", limit, async (c) => {
    const id = validate(machine, c.req.param("id"));
    desktop.replace(id, await readBody(c, snapshot));
    return c.json({ ok: true });
  });
  routes.delete("/desktop/ai-chats/:id", (c) => {
    desktop.remove(c.req.param("id"));
    return c.json({ ok: true });
  });
  return routes;
}
