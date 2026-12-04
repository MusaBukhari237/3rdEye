import { createApp } from "../src/app.js";
import { ChatService } from "../src/chat/service.js";
import type { Config } from "../src/config.js";
import { openDatabase } from "../src/db/index.js";
import { silentLogger } from "../src/log.js";
import {
  OpencodeError,
  type MessageWithParts,
  type OpencodeApi,
  type OpencodeEvent,
  type Part,
  type PromptInput,
  type ProviderAuthMethod,
  type RawProvider,
  type Session,
  type SessionStatus,
} from "../src/opencode/api.js";
import { EventHub } from "../src/opencode/events.js";
import { ProviderService } from "../src/opencode/providers.js";
import { attachActivity } from "../src/repo/activity.js";
import { chatSessionAgent } from "../src/repo/chatSessions.js";

export const API_TOKEN = "test-api-token-0123456789";
export const MCP_TOKEN = "test-mcp-token-0123456789";

export const testConfig = (overrides: Partial<Config> = {}): Config => ({
  host: "127.0.0.1",
  agentRuntime: "opencode",
  apiToken: API_TOKEN,
  mcpToken: MCP_TOKEN,
  opencodeUrl: "http://opencode.invalid:4096",
  opencodePassword: "secret",
  dataDir: "unused",
  vaultDir: "unused",
  vapid: { publicKey: "public-key", privateKey: "private-key", subject: "mailto:test@example.com" },
  geminiApiKey: null,
  port: 0,
  ytDlpPath: "yt-dlp",
  ffmpegPath: "ffmpeg",
  ffprobePath: "ffprobe",
  ...overrides,
});

/** What the fake model does with one prompt. */
export interface FakeReply {
  /** Reply text. */
  text?: string;
  /** The model answers with an error (OpenCode returns 200 with info.error). */
  error?: string;
  /** The request itself fails (OpenCode returns a 500). */
  throws?: string;
  /** A tool ran to completion during this attempt. */
  usedTool?: boolean;
}

export type Responder = (sessionID: string, input: PromptInput) => FakeReply | Promise<FakeReply>;

export class FakeOpencode implements OpencodeApi {
  readonly prompts: { sessionID: string; input: PromptInput }[] = [];
  readonly sessions = new Map<string, { session: Session; messages: MessageWithParts[] }>();
  readonly deletedSessions: string[] = [];
  readonly calls: string[] = [];
  responder: Responder = () => ({ text: "ok" });
  healthy = true;
  statuses: Record<string, SessionStatus> = {};
  providers: { all: RawProvider[]; connected: string[] } = { all: [], connected: [] };
  configured: RawProvider[] = [];
  methods: Record<string, ProviderAuthMethod[]> = {};
  mcp: Record<string, { status: string }> = { home: { status: "connected" } };
  private counter = 0;

  private nextId(prefix: string) {
    return `${prefix}_${String(++this.counter).padStart(4, "0")}`;
  }

  private stored(sessionID: string) {
    const found = this.sessions.get(sessionID);
    if (!found) throw new OpencodeError(404, `Session not found: ${sessionID}`);
    return found;
  }

  async health() {
    return this.healthy;
  }
  async listProviders() {
    return this.providers;
  }
  async configProviders() {
    return this.configured;
  }
  async authMethods() {
    return this.methods;
  }
  async oauthAuthorize(providerID: string, method: number) {
    this.calls.push(`authorize ${providerID} ${method}`);
    return { url: "https://login.example/x", method: "code" as const, instructions: "Paste the code" };
  }
  async oauthCallback(providerID: string, method: number, code?: string) {
    this.calls.push(`callback ${providerID} ${method} ${code ?? ""}`.trim());
    if (code === "bad") throw new OpencodeError(400, "ProviderAuthOauthCallbackFailed");
  }
  async setApiKey(providerID: string, key: string) {
    this.calls.push(`setKey ${providerID} ${key}`);
  }
  async removeAuth(providerID: string) {
    this.calls.push(`removeAuth ${providerID}`);
  }
  async dispose() {
    this.calls.push("dispose");
  }
  async listSessions() {
    return [...this.sessions.values()].map((s) => s.session);
  }
  async createSession(title?: string) {
    const id = this.nextId("ses");
    const session = { id, title: title ?? "New session", time: { created: Date.now(), updated: Date.now() } } as Session;
    this.sessions.set(id, { session, messages: [] });
    return session;
  }
  async deleteSession(sessionID: string) {
    this.stored(sessionID);
    this.sessions.delete(sessionID);
    this.deletedSessions.push(sessionID);
  }
  async sessionStatus() {
    return this.statuses;
  }
  async abort(sessionID: string) {
    this.calls.push(`abort ${sessionID}`);
  }
  async messages(sessionID: string) {
    return [...this.stored(sessionID).messages];
  }
  async deleteMessage(sessionID: string, messageID: string) {
    const stored = this.stored(sessionID);
    stored.messages = stored.messages.filter((m) => m.info.id !== messageID);
  }

  async prompt(sessionID: string, input: PromptInput): Promise<MessageWithParts> {
    const stored = this.stored(sessionID);
    this.prompts.push({ sessionID, input });
    const userId = this.nextId("msg");
    stored.messages.push({
      info: { id: userId, sessionID, role: "user" } as MessageWithParts["info"],
      parts: input.parts.map((p) => ({ ...p, id: this.nextId("prt"), sessionID, messageID: userId }) as Part),
    });
    const reply = await this.responder(sessionID, input);
    if (reply.throws) throw new OpencodeError(500, reply.throws);
    const id = this.nextId("msg");
    const parts: Part[] = [];
    if (reply.usedTool) {
      parts.push({
        id: this.nextId("prt"),
        type: "tool",
        tool: "home_todo_add",
        callID: "call",
        state: { status: "completed", title: "Added" },
      } as unknown as Part);
    }
    if (reply.text) parts.push({ id: this.nextId("prt"), type: "text", text: reply.text } as Part);
    const message: MessageWithParts = {
      info: {
        id,
        sessionID,
        role: "assistant",
        ...(reply.error ? { error: { name: "APIError", data: { message: reply.error } } } : {}),
      } as MessageWithParts["info"],
      parts,
    };
    this.sessions.get(sessionID)?.messages.push(message);
    return message;
  }

  async subscribe(signal: AbortSignal): Promise<AsyncIterable<OpencodeEvent>> {
    return (async function* () {
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
    })();
  }
  async rejectPermission(requestID: string) {
    this.calls.push(`rejectPermission ${requestID}`);
  }
  async rejectQuestion(requestID: string) {
    this.calls.push(`rejectQuestion ${requestID}`);
  }
  async mcpStatus() {
    return this.mcp;
  }
  async mcpConnect(name: string) {
    this.calls.push(`mcpConnect ${name}`);
  }
}

export function testContext(config: Config = testConfig()) {
  const db = openDatabase(":memory:");
  const api = new FakeOpencode();
  const events = new EventHub(api, {
    onActivity: (id, activity, agent) => {
      const actor = agent ?? chatSessionAgent(db, id);
      return actor ? attachActivity(db, activity, id, actor) : undefined;
    },
    isChatSession: (id) => chatSessionAgent(db, id) !== undefined,
    logger: silentLogger,
  });
  const chat = new ChatService({ db, api, events, logger: silentLogger });
  const providers = new ProviderService({ api, logger: silentLogger, refreshRetryMs: 5 });
  let kicks = 0;
  const app = createApp({
    config,
    db,
    api,
    events,
    chat,
    providers,
    logger: silentLogger,
    onLibraryQueued: () => kicks++,
    heartbeatMs: 20,
  });

  /** Call the app with the API token. */
  async function request(method: string, url: string, body?: unknown, token: string | null = config.apiToken) {
    const response = await app.request(url, {
      method,
      headers: {
        ...(token === null ? {} : { authorization: `Bearer ${token}` }),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : null) as any };
  }

  return { db, api, events, chat, providers, app, request, config, kicks: () => kicks };
}
