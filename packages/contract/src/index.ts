// Shared types for 3rdEye. Source of truth: docs/ARCHITECTURE.md

export const APP_NAME = "3rdEye";

export type TodoStatus = "open" | "done";
export type Source = "me" | "brain" | "library" | "hq" | "job";

/** Where an open to-do stands on the board. A finished one has status "done". */
export type TodoStage = "todo" | "doing" | "waiting";

export interface TodoStep {
  text: string;
  done: boolean;
}

/** Built-in illustrations, stored in `cover` as "art:<name>". The agents pick the closest one. */
export const COVER_ART = [
  "bill", "money", "email", "chat", "call", "meeting", "people", "design", "code", "server", "video", "reading",
  "writing", "idea", "shopping", "delivery", "home", "repair", "health", "food", "travel", "car", "document", "study",
  "launch", "security", "plant", "routine",
] as const;
export type CoverArt = (typeof COVER_ART)[number];

export interface Todo {
  id: string;
  title: string;
  /** One short line that brings the whole thing back at a glance: what it is and why. */
  gist: string;
  description: string;
  project: string;
  status: TodoStatus;
  stage: TodoStage;
  /** "" | "art:<name>" | "/files/<id>" (an upload or the picture of a linked page). */
  cover: string;
  steps: TodoStep[];
  /** null | "daily" | "weekdays" | "weekly:mon,thu" | "monthly:15" */
  repeat: string | null;
  /** Shared by every occurrence of a repeating to-do. */
  series_id: string | null;
  priority: 0 | 1 | 2 | 3;
  due_at: string | null;
  remind_at: string | null;
  reminded_at: string | null;
  source: Source;
  created_at: string;
  updated_at: string;
  done_at: string | null;
}

export type TodoInput = Pick<Todo, "title"> &
  Partial<
    Pick<
      Todo,
      "gist" | "description" | "project" | "stage" | "cover" | "steps" | "repeat" | "priority" | "due_at" | "remind_at" | "source"
    >
  >;

export interface Today {
  overdue: Todo[];
  today: Todo[];
  upcoming_reminders: Todo[];
  new_captures: number;
}

export interface Capture {
  id: string;
  kind: "text" | "link";
  content: string;
  status: "new" | "processed" | "dismissed";
  note: string;
  created_at: string;
  processed_at: string | null;
}

export type LibraryStatus = "queued" | "downloading" | "analyzing" | "filing" | "done" | "failed";
export type Platform = "youtube" | "instagram" | "tiktok" | "web" | "pdf" | "other";

export interface LibraryItem {
  id: string;
  url: string;
  title: string;
  status: LibraryStatus;
  platform: Platform;
  department: string;
  category: string;
  topic: string;
  summary: string;
  note_path: string;
  error: string;
  created_at: string;
  updated_at: string;
}

export interface LibraryTreeNode {
  department: string;
  categories: { category: string; topics: string[] }[];
}

export type AgentName = "hq" | "brain" | "library";
export type AgentRuntime = "opencode" | "builtin";

export interface Settings {
  "models.brain": string;
  "models.hq": string;
  "models.library": string;
  "models.media": string;
  "models.media_api": string;
  "models.fallback": string;
  "media.route": "antigravity" | "gemini_api";
  timezone: string;
  /** What the agents and the greeting call the person using the app. May be empty. */
  "owner.name": string;
  "heartbeat.enabled": boolean;
  /** Local times, "HH:MM". */
  "heartbeat.times": string[];
  "heartbeat.sources": HeartbeatSource[];
  "models.heartbeat": string;
  "instagram.cookies": string;
  [key: string]: unknown;
}

export interface ProviderInfo {
  id: string;
  name: string;
  connected: boolean;
  models: { id: string; name: string }[];
  base_url?: string;
}

export interface ProviderKeyInput {
  key?: string;
  base_url?: string;
}

export interface ProvidersResponse {
  runtime?: AgentRuntime;
  providers: ProviderInfo[];
  auth_methods: Record<string, { type: "oauth" | "api"; label: string }[]>;
}

export interface OAuthStart {
  url: string;
  method: "auto" | "code";
  instructions: string;
}

export interface ChatSession {
  id: string;
  title: string;
  agent: AgentName;
  updated: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  parts: unknown[];
}

export interface ChatEvent {
  session_id: string;
  type: "delta" | "done" | "error" | "tool" | "change";
  text?: string;
  /** Set when type is "change": something the agent just did, with undo. */
  activity?: Activity;
}

/** What the owner is looking at, sent with each message so "this" means something. */
export interface ChatContext {
  page: "today" | "todos" | "memory" | "library" | "other";
  todo_id?: string;
  note_path?: string;
}

// Memory: the Obsidian vault

export interface MemoryNode {
  path: string;
  name: string;
  kind: "folder" | "note" | "file";
  updated: string;
}

export interface MemoryLink {
  path: string;
  title: string;
  excerpt: string;
}

export interface MemoryNote {
  path: string;
  title: string;
  content: string;
  /** Send back as base_hash when saving; a mismatch means someone else changed the note. */
  hash: string;
  updated: string;
  backlinks: MemoryLink[];
}

export interface MemoryGraph {
  nodes: { path: string; title: string; links: number }[];
  edges: [string, string][];
}

export interface MemoryVersion {
  id: string;
  at: string;
  author: string;
  message: string;
}

// Everything agents change, so the owner can see and undo it

export interface Activity {
  id: string;
  at: string;
  actor: "me" | AgentName | "heartbeat" | "external";
  kind: "todo" | "memory" | "library" | "capture" | "finding";
  action: "add" | "update" | "complete" | "delete" | "move";
  /** Plain words: 'Added "Pay the internet bill"'. */
  title: string;
  /** To-do id, note path or library id. */
  ref: string;
  can_undo: boolean;
  undone_at: string | null;
}

// Heartbeat

export type HeartbeatSource = "todos" | "memory" | "chats" | "email";

export interface HeartbeatFinding {
  id: string;
  source: HeartbeatSource;
  title: string;
  detail: string;
  /** Where it came from: a link, if there is one. */
  url: string;
  /** The to-do it made or is about. */
  todo_id: string | null;
  state: "new" | "kept" | "dismissed";
}

export interface HeartbeatRun {
  id: string;
  started_at: string;
  finished_at: string | null;
  status: "running" | "done" | "failed";
  trigger: "schedule" | "manual";
  summary: string;
  error: string;
  findings: HeartbeatFinding[];
}

export interface Heartbeat {
  next_run: string | null;
  runs: HeartbeatRun[];
}

// Email, read only

export interface MailAccount {
  id: string;
  /** What the owner calls it, e.g. "Work". Falls back to the address. */
  label: string;
  email: string;
  host: string;
  port: number;
  username: string;
  status: "ok" | "error";
  error: string;
  last_checked: string | null;
}

/** The password is stored encrypted and never sent back. host, port and username are worked out from the address when left out. */
export type MailAccountInput = { email: string; password: string; label?: string; host?: string; port?: number; username?: string };

export interface MailMessage {
  account_id: string;
  id: string;
  from: string;
  subject: string;
  at: string;
  unread: boolean;
  /** The first part of the text, without quoted replies. */
  snippet: string;
}

export interface MailMessageDetail extends MailMessage {
  /** A bounded plain-text excerpt, with quoted replies and attachments omitted. */
  text: string;
}
