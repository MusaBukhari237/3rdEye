import type { Todo, TodoInput } from "@thirdeye/contract";
import type { ModelRole } from "@thirdeye/contract/agents";
import type { AppLink } from "@thirdeye/contract/apps";
import type { ChatContext, FileRef } from "@thirdeye/contract/chat";
import type { Capture, CaptureInput, HeartbeatStep, Thumb } from "@thirdeye/contract/live";

export type { ToolManifest, ToolPermission, ToolSetting } from "@thirdeye/contract/tools";
export type { Capture, FileRef, Thumb, Todo };

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonSchema = Record<string, unknown>;
export type SettingValue = string | boolean | number;
export type ToolSettings = Record<string, SettingValue>;
export type VisibleItem = NonNullable<ChatContext["visible"]>[number];
export type MaybePromise<T> = T | Promise<T>;

export interface ToolEnvironment {
  theme: "light" | "dark";
  /** App size as a percentage, from 80 to 150. */
  size: number;
  wallpaper: string;
  language: string;
  timezone: string;
  owner: string;
  settings: ToolSettings;
  compact: boolean;
  /** 3rdEye's title sits under its nav (a big app size): te-page leaves more room at the top. */
  cramped?: boolean;
  /** What 3rdEye's address asks the page to show, for example { open: "<mail id>" } from a to-do's link. */
  query?: Record<string, string>;
}

export interface AiQuestion {
  role?: ModelRole;
  system?: string;
  text: string;
  json?: JsonSchema | true;
  files?: (string | FileRef)[];
}

export interface ToolNotice {
  title: string;
  body?: string;
  href?: string;
}

export interface ToolCalls {
  todos: {
    list(query?: { status?: Todo["status"]; q?: string }): Promise<Todo[]>;
    add(todo: TodoInput): Promise<Todo>;
    update(id: string, patch: Partial<TodoInput & Pick<Todo, "status">>): Promise<Todo>;
  };
  apps: {
    list(refresh?: string): Promise<Pick<AppLink, "id" | "type" | "name" | "logo" | "status" | "inside" | "account">[]>;
    find(q: string): Promise<{ app: string; action: string; title: string; about: string; input_schema: string }[]>;
    use(app: string, action: string, input?: Record<string, unknown>): Promise<unknown>;
    connect(app: string, toolkit: string): Promise<WaySignIn>;
  };
  memory: {
    search(query: string): Promise<unknown[]>;
    read(path: string): Promise<{ path: string; content: string }>;
    write(path: string, content: string): Promise<unknown>;
    append(path: string, content: string): Promise<unknown>;
  };
  captures: {
    list(query?: { status?: Capture["status"]; q?: string }): Promise<Capture[]>;
    add(input: CaptureInput): Promise<Capture>;
  };
  ai: {
    ask<T = string>(question: AiQuestion): Promise<T>;
  };
  storage: {
    get<T = Json>(key: string): Promise<T | null>;
    set(key: string, value: Json): Promise<void>;
    delete(key: string): Promise<void>;
    list(prefix?: string): Promise<string[]>;
  };
  settings: {
    get(): Promise<ToolSettings>;
    set(values: ToolSettings): Promise<ToolSettings>;
    set(key: string, value: SettingValue): Promise<ToolSettings>;
  };
  chat: {
    open(input: { text: string; files?: string[]; send?: boolean }): Promise<void>;
  };
  files: {
    url(file: string | FileRef): Promise<string>;
  };
  status(text: string): Promise<void>;
  badge(count: number): Promise<void>;
  problem(text: string, options?: { fix: "setup" }): Promise<void>;
  setupDone(): Promise<void>;
}

export interface ToolBrowser extends ToolCalls {
  readonly ready: Promise<ToolEnvironment>;
  readonly environment: ToolEnvironment | undefined;
  readonly compact: boolean;
  call<T = Json>(method: string, params?: unknown): Promise<T>;
  on<T = Json>(event: string, listener: (data: T) => void): () => void;
  visible(items: VisibleItem[]): void;
  open(href: string): Promise<void>;
  toast(text: string, options?: { undo?: () => void }): Promise<void>;
  confirm(input: { title: string; body?: string; yes?: string }): Promise<boolean>;
  icon(name: string): Promise<string>;
  logo(name: string): Promise<{ name: string; color: string; src: string | null }>;
  files: ToolCalls["files"] & {
    pick(options?: { accept?: string; multiple?: boolean }): Promise<FileRef[]>;
    upload(file: File): Promise<FileRef>;
  };
}

export interface ToolHeartbeatBeat {
  id: string;
  since: Date;
  signal: AbortSignal;
  step(kind: HeartbeatStep["kind"], title: string, detail?: string): void;
}

export interface ToolHeartbeatResult {
  summary: string;
  data?: unknown;
  findings?: { title: string; detail: string; url?: string; thumb?: Thumb; todo_id?: string }[];
}

export interface ToolSkill {
  about: string;
  /** JSON Schema object, or a map of property names to JSON Schemas. */
  input: JsonSchema;
  writes: boolean;
  risky?: boolean;
  run(ctx: ToolContext, input: Record<string, unknown>): MaybePromise<unknown>;
}

/** A chat another AI app keeps on this computer. */
export interface AiChat {
  id: string;
  app: string;
  title: string;
  /** Name of the folder it worked in. */
  project: string;
  at: string;
  /** Nobody looked since. null = that app doesn't keep it. */
  unread: boolean | null;
  /** Set when another computer shared it, with that computer's name. */
  computer?: string;
}

export interface ToolContext extends ToolCalls {
  /** Permission "ai-chats". Only reading. */
  chats: {
    list(query?: { days?: number; apps?: string[] }): Promise<{ apps: { id: string; name: string; logo: string; found: boolean; chats: number }[]; chats: AiChat[] }>;
    read(id: string): Promise<{ chat: AiChat; messages: { role: "you" | "ai"; text: string; at: string }[] } | null>;
  };
  readonly dir: string;
  environment(): Promise<Pick<ToolEnvironment, "timezone" | "language" | "owner">>;
  readonly signal: AbortSignal;
  emit(event: string, data?: unknown): void;
  log(message: string): void;
  every(ms: number, fn: () => MaybePromise<void>): () => void;
  notify(notice: ToolNotice): Promise<void>;
  /** The built-in Focus timer can briefly hold notifications. Zero releases them. */
  holdNotices(milliseconds: number): Promise<void>;
  secrets: {
    get(key: string): Promise<string | null>;
    set(key: string, value: string | null): Promise<void>;
  };
  skills: {
    add(name: string, skill: ToolSkill): Promise<void>;
    add(skills: Record<string, ToolSkill>): Promise<void>;
  };
  heartbeat: {
    register(handler: NonNullable<ToolDefinition["heartbeat"]>): Promise<void>;
  };
  ai: ToolCalls["ai"] & {
    hear(input: { file: string | FileRef; hint?: string }): Promise<string>;
    see(input: { files: (string | FileRef)[]; text: string }): Promise<string>;
    draw(input: { prompt: string; files?: (string | FileRef)[]; size?: "3:2" | "1:1" }): Promise<FileRef>;
  };
  agents: ToolContext["ai"];
  /** Public HTTP(S) only. Returns the body as text. */
  network: {
    fetch(url: string, options?: { method?: "GET" }): Promise<{ status: number; text: string }>;
    probe(url: string): Promise<{ status: number; ms: number; certificate_until: string; problem: string }>;
  };
  files: ToolCalls["files"] & {
    read(file: string | FileRef): Promise<Uint8Array>;
    upload(input: { name: string; mime: string; data: Uint8Array | AsyncIterable<Uint8Array> }): Promise<FileRef>;
  };
  call<T = Json>(toolId: string, skill: string, input?: Record<string, unknown>): Promise<T>;
}

export interface ToolDefinition {
  start?(ctx: ToolContext): MaybePromise<void>;
  stop?(ctx: ToolContext): MaybePromise<void>;
  methods?: Record<string, (ctx: ToolContext, params: any) => MaybePromise<unknown>>;
  heartbeat?(ctx: ToolContext, beat: ToolHeartbeatBeat): MaybePromise<ToolHeartbeatResult>;
  skills?: Record<string, ToolSkill>;
  command?(ctx: ToolContext, id: string): MaybePromise<void>;
  settingsChanged?(ctx: ToolContext): MaybePromise<void>;
}

export declare const defineTool: <T extends ToolDefinition>(tool: T) => T;

declare global {
  const te: ToolBrowser;
  interface Window { readonly te: ToolBrowser }
}

/** A way to connect a tool through an app the owner already has in Settings, Apps (Composio and others), instead of signing in again. */
export interface Way {
  /** "<app link id>/<app inside it>", for example "composio-work/gmail". */
  id: string;
  /** "Gmail" */
  name: string;
  logo: string;
  /** "Composio, Work" */
  through: string;
  /** Who it is signed in as, when known. */
  account: string;
  /** false: the app is there but this part of it isn't signed in yet. Adding it then answers with an address to open. */
  ready: boolean;
}
/** What adding a way answers when it needs a sign-in first. Try again when the owner is back. */
export interface WaySignIn { sign_in: string }

export interface WayProvider { id: string; name: string; logo: string; aliases?: string[]; multiple?: boolean }
export interface ConnectedWay extends Way { app: string; service: string; toolkit: boolean; accountId?: string }
export declare function appObject(value: unknown): Record<string, unknown>;
export declare function appPayload(result: unknown): unknown;
export declare function appWays(ctx: ToolContext, providers: readonly WayProvider[], used?: string[], refresh?: string): Promise<ConnectedWay[]>;
export declare function chooseWay(ctx: ToolContext, providers: readonly WayProvider[], id: string): Promise<ConnectedWay | WaySignIn>;
export declare function useWay(ctx: ToolContext, way: ConnectedWay, slug: string, input: Record<string, unknown>, direct?: string, adapt?: boolean): Promise<unknown>;
