// Shared types for 3rdEye: to-dos, memory, settings and activity.
// Other areas have their own files: ./agents, ./apps, ./chat, ./tools and ./live (docs/V3.md).
import type { HeartbeatSlot, NoticeSettings, Onboarding, Thumb } from "./live.js";

export const APP_NAME = "3rdEye";

export type TodoStatus = "open" | "done";
export type Source = "me" | "brain" | "library" | "hq" | "job";

/** Where an open to-do stands on the board. A finished one has status "done". */
export type TodoStage = "todo" | "doing" | "waiting";

export interface TodoOrigin {
  /** "WhatsApp, Sara", "Email from the bank", "Voice note". */
  label: string;
  /** Link outside, or a page inside the app. */
  url: string;
  /** The tool that made it. */
  tool_id?: string;
}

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
  /** What to draw. null = guess a built-in scene from the words. Wins over `cover`. */
  thumb: Thumb | null;
  /** Where it came from, so the owner can go back to it. */
  origin: TodoOrigin | null;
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
      "gist" | "description" | "project" | "stage" | "cover" | "thumb" | "origin" | "steps" | "repeat" | "priority" | "due_at" | "remind_at" | "source"
    >
  >;

export interface Today {
  overdue: Todo[];
  today: Todo[];
  upcoming_reminders: Todo[];
  new_captures: number;
}

export type Platform = "youtube" | "instagram" | "tiktok" | "web" | "pdf" | "other";

export interface Settings {
  timezone: string;
  /** What the agents and the greeting call the person using the app. May be empty. */
  "owner.name": string;
  onboarding: Onboarding;
  /** Ids in order: "today", "todos", "memory", "chat", "capture", "tool:<id>". */
  "nav.order": string[];
  "heartbeat.enabled": boolean;
  "heartbeat.slots": HeartbeatSlot[];
  "auto.captures": boolean;
  "auto.heartbeat": boolean;
  "auto.thumbs": boolean;
  "auto.tools"?: boolean;
  "dates.language"?: string;
  "auto.images": "off" | "ask" | "on";
  notices: NoticeSettings;
  /** Command id → "Ctrl+Shift+K". */
  shortcuts: Record<string, string>;
  /** Also models.<role>, effort.<role>, models.starred, today.layout, dock. See docs/V3.md. */
  [key: string]: unknown;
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
  nodes: { path: string; title: string; links: number; folder?: string; updated?: string }[];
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
  /** "me", "chat", "capture", "heartbeat", "import", "mcp" (another AI app), "external" (edited outside) or "tool:<id>". */
  actor: string;
  kind: "todo" | "memory" | "library" | "capture" | "finding" | "app";
  action: "add" | "update" | "complete" | "delete" | "move";
  /** Plain words: 'Added "Pay the internet bill"'. */
  title: string;
  /** To-do id, note path or library id. */
  ref: string;
  can_undo: boolean;
  undone_at: string | null;
}
