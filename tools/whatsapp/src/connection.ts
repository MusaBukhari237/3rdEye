import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { ToolContext } from "@thirdeye/tool-sdk";
import makeSocket, {
  BufferJSON, DisconnectReason, downloadMediaMessage, initAuthCreds, jidNormalizedUser, normalizeMessageContent,
  proto, type AuthenticationCreds, type SignalKeyStore, type SignalDataTypeMap, type WAMessage,
} from "baileys";
import type { Chat, Message } from "./types.ts";

export type Packet = { chat: string; name: string; group: boolean; message: Message; mentioned: boolean; live: boolean; raw?: string };
export interface Connection {
  close(): void;
  logout(): Promise<void>;
  media(raw: string): Promise<{ name: string; mime: string; data: AsyncIterable<Uint8Array> }>;
  /** A text message, only when the owner said yes. */
  send(chat: string, text: string): Promise<void>;
}
interface Events {
  qr(value: string): void;
  scanned(): void;
  opened(phone: string): void;
  closed(reason: "logout" | "restart" | "lost"): void;
  messages(packets: Packet[]): void;
  chat(jid: string, update: Partial<Pick<Chat, "name" | "muted">>): void;
}

const logger = { level: "silent", trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {}, child() { return this; } };

async function auth(ctx: ToolContext, id: string) {
  const secret = "wa:" + id;
  let encoded = await ctx.secrets.get(secret);
  if (!encoded) {
    encoded = randomBytes(32).toString("base64");
    await ctx.secrets.set(secret, encoded);
  }
  const key = Buffer.from(encoded, "base64");
  const db = new DatabaseSync(join(ctx.dir, "auth-" + id + ".sqlite"));
  db.exec("CREATE TABLE IF NOT EXISTS keys (id TEXT PRIMARY KEY,data BLOB NOT NULL)");
  function read(id: string): unknown {
    const row = db.prepare("SELECT data FROM keys WHERE id = ?").get(id);
    if (!(row?.data instanceof Uint8Array)) return undefined;
    const bytes = Buffer.from(row.data);
    const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString(), BufferJSON.reviver);
  }
  function write(id: string, value: unknown) {
    if (value === null || value === undefined) {
      db.prepare("DELETE FROM keys WHERE id = ?").run(id);
      return;
    }
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    const data = Buffer.concat([cipher.update(JSON.stringify(value, BufferJSON.replacer)), cipher.final()]);
    db.prepare("INSERT OR REPLACE INTO keys VALUES (?,?)").run(id, Buffer.concat([nonce, cipher.getAuthTag(), data]));
  }
  const creds = (read("creds") as AuthenticationCreds | undefined) ?? initAuthCreds();
  const keys: SignalKeyStore = {
    async get<T extends keyof SignalDataTypeMap>(type: T, ids: string[]) {
      const entries = ids.map((id) => {
        const value = read(type + ":" + id);
        return [id, type === "app-state-sync-key" && value ? proto.Message.AppStateSyncKeyData.fromObject(value as object) : value] as const;
      });
      return Object.fromEntries(entries) as Record<string, SignalDataTypeMap[T]>;
    },
    async set(data) {
      db.exec("BEGIN");
      try {
        for (const [type, entries] of Object.entries(data)) {
          for (const [id, value] of Object.entries(entries ?? {})) write(type + ":" + id, value);
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return { state: { creds, keys }, save: () => write("creds", creds), close: () => db.close() };
}

export function packetFrom(value: WAMessage, me: string, live: boolean, ownLid = ""): Packet | null {
  const key = value.key;
  const jid = key.remoteJid;
  const body = normalizeMessageContent(value.message);
  const time = Number(value.messageTimestamp) * 1000;
  if (!jid || !key.id || !body || !Number.isFinite(time) || time <= 0 || time > Date.now() + 3600000 ||
      !/@(g\.us|s\.whatsapp\.net|lid)$/.test(jid)) return null;
  const group = jid.endsWith("@g.us");
  const from = key.fromMe ? "You" : (value.pushName || key.participant?.split("@")[0] || jid.split("@")[0]).slice(0, 100);
  const media = body.audioMessage || body.imageMessage || body.videoMessage || body.documentMessage || body.stickerMessage;
  const context = body.extendedTextMessage?.contextInfo ?? (media && "contextInfo" in media ? media.contextInfo : undefined);
  const mentions = context?.mentionedJid?.map(jidNormalizedUser) ?? [];
  const kind: Message["kind"] = body.audioMessage ? "voice" : body.imageMessage ? "image" : body.videoMessage ? "video" :
    body.documentMessage ? "file" : body.stickerMessage ? "sticker" : body.locationMessage ? "place" :
    body.contactMessage || body.contactsArrayMessage ? "contact" : body.pollCreationMessage ? "poll" : "text";
  const text = (body.conversation || body.extendedTextMessage?.text || body.imageMessage?.caption ||
    body.videoMessage?.caption || body.documentMessage?.caption || "").slice(0, 2600);
  if (kind === "text" && !text) return null;
  const quoted = normalizeMessageContent(context?.quotedMessage);
  const quote = quoted?.conversation ?? quoted?.extendedTextMessage?.text;
  const message: Message = {
    id: key.id, at: new Date(time).toISOString(), mine: !!key.fromMe, from, kind, text, heard: "",
    seconds: body.audioMessage?.seconds ?? body.videoMessage?.seconds ?? 0, file: body.documentMessage?.fileName?.slice(0, 180) ?? "",
    quote: quote ? { from: context?.participant?.split("@")[0] ?? "", text: quote.slice(0, 350) } : null, reactions: [], deleted: false,
  };
  const raw = media ? JSON.stringify({ key, message: body }, BufferJSON.replacer) : undefined;
  return { chat: jid, name: group || key.fromMe ? jid.split("@")[0] : from, group, message, live,
    mentioned: mentions.includes(jidNormalizedUser(me)) || (!!ownLid && mentions.includes(jidNormalizedUser(ownLid))), raw };
}

export async function connect(ctx: ToolContext, id: string, events: Events): Promise<Connection> {
  const session = await auth(ctx, id);
  const socket = makeSocket({
    auth: session.state, logger, markOnlineOnConnect: false, printQRInTerminal: false, fireInitQueries: false,
    syncFullHistory: false, getMessage: async () => undefined,
    shouldIgnoreJid: (jid) => !/@(g\.us|s\.whatsapp\.net|lid)$/.test(jid),
  });
  let closed = false;
  const names = new Map<string, string>();
  function close() {
    if (closed) return;
    closed = true;
    socket.end(undefined);
    session.close();
  }
  socket.ev.on("creds.update", () => { if (!closed) session.save(); });
  socket.ev.on("connection.update", (update) => {
    if (closed) return;
    if (update.qr) events.qr(update.qr);
    if (update.isNewLogin) events.scanned();
    if (update.connection === "open") events.opened(socket.user?.id?.split(/[:@]/)[0] ?? "");
    if (update.connection === "close") {
      const error = update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined;
      const code = error?.output?.statusCode;
      close();
      events.closed(code === DisconnectReason.loggedOut ? "logout" : code === DisconnectReason.restartRequired ? "restart" : "lost");
    }
  });
  function receive(messages: WAMessage[], live: boolean) {
    if (closed) return;
    const packets = [];
    for (const value of messages) {
      const packet = packetFrom(value, socket.user?.id ?? "", live, socket.user?.lid ?? "");
      if (!packet) continue;
      packet.name = names.get(packet.chat) ?? packet.name;
      packets.push(packet);
    }
    events.messages(packets);
  }
  function updateChats(chats: { id?: string | null; name?: string | null; muteEndTime?: unknown }[]) {
    for (const chat of chats) {
      if (!chat.id) continue;
      if (chat.name) names.set(chat.id, chat.name.slice(0, 100));
      events.chat(chat.id, {
        ...(chat.name ? { name: chat.name.slice(0, 100) } : {}),
        ...(chat.muteEndTime != null ? { muted: Number(chat.muteEndTime) * 1000 > Date.now() } : {}),
      });
    }
  }
  socket.ev.on("messages.upsert", ({ messages, type }) => receive(messages, type === "notify"));
  socket.ev.on("messaging-history.set", ({ messages, chats }) => { updateChats(chats); receive(messages, false); updateChats(chats); });
  socket.ev.on("chats.upsert", updateChats);
  socket.ev.on("chats.update", updateChats);
  return {
    close,
    async logout() { if (!closed) await socket.logout(); close(); },
    async send(chat, text) {
      if (closed) throw new Error("This number is not connected right now.");
      await socket.sendMessage(chat, { text });
    },
    async media(raw) {
      const message = JSON.parse(raw, BufferJSON.reviver) as WAMessage;
      const body = normalizeMessageContent(message.message);
      const item = body?.audioMessage || body?.imageMessage || body?.videoMessage || body?.documentMessage || body?.stickerMessage;
      const mime = item?.mimetype?.split(";")[0] ?? "application/octet-stream";
      const name = body?.documentMessage?.fileName?.replace(/[^\w .-]/g, "_").slice(0, 120) || "WhatsApp media";
      if (!item) throw new Error("This file is unavailable.");
      if (Number(item.fileLength ?? 0) > 200 * 1024 * 1024) throw new Error("Files must be smaller than 200 MB.");
      return { name, mime, data: await downloadMediaMessage(message, "stream", {}) };
    },
  };
}
