// Things that are new in v3 and shared by several pages. See docs/V3.md.
import type { ChatEvent, FileRef } from "./chat.js";
import type { Job } from "./agents.js";

// Pictures that are drawn by the app instead of generated

export type Thumb =
  /** A built-in scene. */
  | { kind: "art"; name: string }
  /** An uploaded, fetched or generated picture. `focus` is where the subject is, 0 to 1. */
  | { kind: "image"; url: string; tint?: string; focus?: [number, number]; made?: boolean }
  /** One or two app logos, with an arrow between them when something moves from one to the other. */
  | { kind: "logos"; from: string; to?: string; label?: string }
  /** A chat bubble that looks like the app it came from. */
  | { kind: "message"; app: "whatsapp" | "email" | "slack" | "sms" | "telegram" | "instagram" | "ai"; from: string; text: string; avatar?: string; at?: string }
  /** The top of a document or note. */
  | { kind: "note"; title: string; lines: string[]; tint?: string }
  | { kind: "chart"; chart: "bars" | "line" | "ring"; values: number[]; label: string; big?: string; tint?: string }
  /** One number or word that says it all: "PKR 4,200", "3 days". */
  | { kind: "big"; text: string; label: string; tint?: string };

// Captures

export type CaptureStatus = "new" | "working" | "done" | "waiting" | "failed" | "dismissed";

export interface Capture {
  id: string;
  /** Short title the agent gave it. "" until then. */
  title: string;
  content: string;
  files: FileRef[];
  /** text | link | voice | image | file | mixed: worked out from what is in it. */
  kind: "text" | "link" | "voice" | "image" | "file" | "mixed";
  status: CaptureStatus;
  /** What came of it, or the question when status is "waiting", or the reason when "failed". */
  note: string;
  /** What was said, when it has a recording. */
  transcript: string;
  /** What it became. */
  links: { kind: "todo" | "memory" | "chat" | "tool"; ref: string; title: string }[];
  /** The agent's session, to look at what it did or go on in Chat. */
  session_id: string | null;
  from: "app" | "dock" | "screenshot" | "share" | "agent" | "phone";
  created_at: string;
  processed_at: string | null;
}

export interface CaptureInput {
  content?: string;
  files?: string[];
  from?: Capture["from"];
  /** false = keep it as it is until asked. Default: the owner's `auto.captures` setting. */
  process?: boolean;
}

// Heartbeat

export interface HeartbeatSlot {
  /** Local time, "HH:MM". */
  time: string;
  /** Part ids that don't run at this time. Everything not listed runs. */
  off: string[];
}

/** Something that takes part: "todos", "memory", "captures", "chats" or "tool:<id>". */
export interface HeartbeatPart {
  id: string;
  label: string;
  /** What it does, in plain words. */
  detail: string;
  icon: string;
}

export interface HeartbeatStep {
  id: string;
  run_id: string;
  /** Part that did it, or "brain". */
  part: string;
  kind: "start" | "read" | "think" | "call" | "found" | "change" | "skip" | "problem" | "end";
  title: string;
  detail: string;
  at: string;
  /** Set on "change": can be undone. */
  activity_id: string | null;
}

export interface HeartbeatFinding {
  id: string;
  run_id: string;
  /** Part that found it, or "brain". */
  source: string;
  title: string;
  detail: string;
  /** Where it came from: a link outside or a page in the app. "" = none. */
  url: string;
  /** The to-do it made or is about. */
  todo_id: string | null;
  thumb: Thumb | null;
  state: "new" | "kept" | "dismissed";
}

export interface HeartbeatRun {
  id: string;
  started_at: string;
  finished_at: string | null;
  status: "running" | "done" | "failed";
  /** The owner ended it early. */
  stopped: boolean;
  trigger: "schedule" | "manual";
  /** Ids of the parts that took part. */
  parts: string[];
  model: string;
  summary: string;
  error: string;
  findings: HeartbeatFinding[];
}

export interface HeartbeatRunDetails extends HeartbeatRun {
  steps: HeartbeatStep[];
}

/** GET /heartbeat */
export interface HeartbeatState {
  next_run: string | null;
  /** Newest first, with a running one on top. */
  runs: HeartbeatRun[];
}

// First-run set-up

export interface Onboarding {
  done: boolean;
  step: "welcome" | "ai" | "pictures" | "memory" | "routines" | "tools" | "build";
}

export interface ImportSource {
  id: string;
  /** "Claude Code", "Codex", "Obsidian: Personal", "Sticky Notes"… */
  name: string;
  kind: "claude" | "codex" | "hermes" | "cursor" | "obsidian" | "sticky_notes" | "folder" | "export" | "text";
  /** Where it was found. */
  where: string;
  /** Number of things that would be read, and what they are: "12 memories, 3 rule files". */
  count: number;
  detail: string;
  /** Ticked when the screen opens. */
  suggested: boolean;
}

export interface ImportStart {
  sources: string[];
  /** What the owner wrote or said. */
  text?: string;
  /** Uploaded exports, notes or documents: file ids. */
  files?: string[];
  /** Extra folders with notes. */
  folders?: string[];
}

export interface ImportRun {
  id: string;
  status: "running" | "done" | "failed" | "stopped";
  /** Plain words for what happens now. */
  now: string;
  read: number;
  total: number;
  notes: number;
  todos: number;
  /** Newest last. Drives the live picture. */
  feed: { at: string; kind: "read" | "note" | "link" | "todo" | "learned"; title: string; path?: string; from?: string }[];
  error: string;
}

/** Something the owner does again and again. Becomes a repeating to-do. */
export interface RoutineInput {
  title: string;
  why?: string;
  repeat: string;
  at?: string;
}

// Notices: what may interrupt the owner, and where

export const NOTICES = ["reminder", "heartbeat", "capture", "chat", "permission", "tool"] as const;
export type NoticeKind = (typeof NOTICES)[number];

export interface NoticePlaces {
  /** A small message inside the app while it is open. */
  app: boolean;
  /** Phone and browser push. */
  push: boolean;
  /** Windows notification from the desktop app. */
  desktop: boolean;
}

export interface NoticeSettings {
  kinds: Record<NoticeKind, NoticePlaces>;
  /** Skip push and desktop while the app is open in front. */
  quiet_when_open: boolean;
  /** Local times, or null. Reminders still come through. */
  quiet_hours: { from: string; to: string } | null;
}

export interface Notice {
  id: string;
  kind: NoticeKind;
  title: string;
  body: string;
  /** Page inside the app. */
  href: string;
  at: string;
}

/** GET /events: one stream for the whole app. "changed" means: load it again. */
export type LiveEvent =
  | { type: "changed"; what: "todos" | "memory" | "captures" | "activity" | "heartbeat" | "tools" | "agents" | "settings" | "import" | "remote" | "apps" }
  | { type: "chat"; event: ChatEvent }
  | { type: "job"; job: Job }
  | { type: "step"; step: HeartbeatStep }
  | { type: "notice"; notice: Notice; places: NoticePlaces }
  | { type: "tool"; tool_id: string; event: string; data: unknown }
  | { type: "go"; href: string }
  /** An agent was asked to change how it looks. Each open screen keeps its own look. */
  | { type: "look"; theme?: "light" | "dark" | "system"; size?: number; wallpaper?: string };
