/**
 * How the parts of the API fit together. Each area is a module that gets the context, puts its service on it,
 * and returns routes and skills. Areas only know each other through the interfaces here.
 */
import type { AgentsState, Features, ModelRole } from "@thirdeye/contract/agents";
import type { AccessMode, ChatPart, ChatSend, ChatSession, FileRef } from "@thirdeye/contract/chat";
import type { Capture, CaptureInput, HeartbeatPart, HeartbeatStep, Notice } from "@thirdeye/contract/live";
import type { Hono } from "hono";
import type { z } from "zod";
import type { Config } from "./config.js";
import type { Apps } from "./apps/service.js";
import type { Db } from "./db/index.js";
import type { Live } from "./live.js";
import type { Logger } from "./log.js";
import type { MemoryVault } from "./memory/vault.js";
import type { SecretStore } from "./secrets.js";

/** Who is calling a skill. Decides the name in Activity and what needs a question first. */
export interface Who {
  /** "chat", "capture", "heartbeat", "tool:mail", "mcp"… */
  actor: string;
  /** The chat it happens in, if any. */
  session_id?: string;
  capture_id?: string;
  readOnly?: boolean;
  signal?: AbortSignal;
  /** Set by whoever runs the agent: ask the owner first, and keep what came of it. */
  policy?: {
    /** Rejects when the owner says no. */
    before?(skill: Skill, input: Record<string, unknown>): Promise<void>;
    after?(skill: Skill, value: unknown): void;
  };
}

/** Something an agent can do with 3rdEye. The same list serves chat, captures and other AI apps over MCP. */
export interface Skill {
  /** snake_case: "todo_add". Skills of tools become "<tool id>_<name>" with dashes turned into underscores. */
  name: string;
  about: string;
  input: z.ZodRawShape;
  writes: boolean;
  /** Can't be undone or reaches outside: the owner is asked first unless the chat has full access. */
  risky?: boolean;
  /** What the owner is asked first, for risky ones. Plain words about this very thing, and what happens then. */
  question?(input: Record<string, unknown>): { title: string; detail?: string };
  run(input: Record<string, unknown>, who: Who): Promise<unknown>;
}

export interface Module {
  routes?: Hono;
  skills?: Skill[];
  start?(): void | Promise<void>;
  stop?(): void | Promise<void>;
}

export type PromptPart = { type: "text"; text: string } | { type: "file"; file: FileRef };

export interface AgentRun {
  role: ModelRole;
  /** Override the role's model and effort. */
  model?: string;
  effort?: string;
  system?: string;
  prompt: string | PromptPart[];
  /** none: answers only. thirdeye: 3rdEye's skills. full: also files, commands and the web, as `access` allows. */
  can: "none" | "thirdeye" | "full";
  /** Limit 3rdEye's skills to these names. */
  skills?: string[];
  access?: AccessMode;
  /** Working folder for can: "full". */
  folder?: string;
  who: Who;
  signal?: AbortSignal;
  timeoutMs?: number;
  onPart?(part: ChatPart): void;
}

export interface AgentReply {
  text: string;
  parts: ChatPart[];
  /** The model that answered: may be the fallback. */
  model: string;
}

export interface AgentsService {
  state(): Promise<AgentsState>;
  features(): Features;
  /** The model a role uses now, or null. Never waits for a provider. */
  resolve(role: ModelRole): { model: string; effort: string } | null;
  /** Not there in tests. */
  setRole?(role: ModelRole, choice: string, effort?: string): Promise<AgentsState> | AgentsState;
  /** One throwaway turn. Falls back once. Rejects with AgentError in plain words; `retryAt` is set for used-up limits. */
  run(run: AgentRun): Promise<AgentReply>;
  /** The same, and the answer must match the schema: finds the JSON in the reply and asks once for a repair. */
  json<T>(run: Omit<AgentRun, "can">, schema: z.ZodType<T>): Promise<{ value: T; model: string }>;
  /** Words from a recording or video. */
  hear(file: FileRef, hint?: string, signal?: AbortSignal): Promise<string>;
  /** What is in pictures, documents or videos. */
  see(files: FileRef[], question: string, signal?: AbortSignal): Promise<string>;
  /** A picture. References keep faces, logos and style. */
  draw(input: { prompt: string; files?: FileRef[]; size?: "3:2" | "1:1" }, signal?: AbortSignal): Promise<FileRef>;
}

export class AgentError extends Error {
  override name = "AgentError";
  constructor(message: string, readonly retryAt?: Date) { super(message); }
}

export interface ChatService {
  create(input: Partial<Pick<ChatSession, "title" | "group_id" | "model" | "effort" | "access" | "origin">>): ChatSession;
  send(sessionId: string, message: ChatSend): void;
}

export interface FilesService {
  save(input: { data: Buffer | NodeJS.ReadableStream; mime: string; name: string }): Promise<FileRef>;
  get(id: string): FileRef;
  /** Path on disk, for programs that need a real file. */
  path(id: string): string;
  read(id: string): Buffer;
  remove(id: string): void;
}

export interface CapturesService {
  add(input: CaptureInput): Capture;
}

export interface HeartbeatSource extends HeartbeatPart {
  /** Does its part of a beat. What it returns is shown to the brain as untrusted text. */
  run(beat: {
    id: string;
    since: Date;
    signal: AbortSignal;
    step(kind: HeartbeatStep["kind"], title: string, detail?: string, activityId?: string): void;
  }): Promise<{ summary: string; data?: unknown; findings?: { title: string; detail: string; url?: string; todo_id?: string }[] }>;
}

export interface HeartbeatService {
  /** Take part in every beat. Returns the way out. */
  register(source: HeartbeatSource): () => void;
}

export interface NoticesService {
  /** Tell the owner, in the places their settings allow. */
  send(notice: Pick<Notice, "kind" | "title" | "body" | "href">): void;
  hold?(milliseconds: number): void;
}

export interface SkillsService {
  list(): Skill[];
  /** Skills that come and go, such as those of tools. */
  add(skills: Skill[]): () => void;
  /** Address and one-off token for an agent's MCP connection. */
  session(who: Who, only?: string[]): { url: string; token: string; end(): void };
}

export interface AppContext {
  /** Stops everything and starts again in this process. Not there in tests. */
  restart?: () => void;
  apps?: Pick<Apps, "summary" | "state" | "find" | "useTool" | "connect" | "check">;
  config: Config;
  db: Db;
  vault: MemoryVault;
  secrets: SecretStore;
  live: Live;
  logger: Logger;
  files: FilesService;
  skills: SkillsService;
  agents: AgentsService;
  chat: ChatService;
  captures: CapturesService;
  heartbeat: HeartbeatService;
  notices: NoticesService;
}
