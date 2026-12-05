// Chat: one harness for everything. See docs/V3.md, "Chat".
import type { Activity } from "./index.js";

/** ask = every change needs a yes. edits = files are fine, commands need a yes. full = no questions. */
export type AccessMode = "ask" | "edits" | "full";

export interface FileRef {
  id: string;
  /** "/files/<id>" */
  url: string;
  name: string;
  mime: string;
  size: number;
}

export interface ChatGroup {
  id: string;
  name: string;
  /** Folder on the machine 3rdEye runs on where chats in this group work. "" = none. */
  folder: string;
  tint: string;
  order: number;
}

export interface ChatSession {
  id: string;
  title: string;
  /** null = not in a group. */
  group_id: string | null;
  pinned: boolean;
  archived: boolean;
  /** "" = the chat role's model. */
  model: string;
  effort: string;
  access: AccessMode;
  /** chat = the Chat page. page = the small box on other pages. */
  origin: "chat" | "page" | "capture" | "dock" | "tool";
  running: boolean;
  /** Finished since the owner last opened it. */
  unread: boolean;
  /** Waits for an answer from the owner. */
  waiting: boolean;
  /** Start of the last message. */
  preview: string;
  created: string;
  updated: string;
}

export type ChatPart =
  | { type: "text"; id: string; text: string }
  | { type: "thinking"; id: string; text: string }
  | { type: "file"; id: string; file: FileRef }
  | {
      type: "tool";
      id: string;
      /** What it did in plain words: "Read notes.md", "Searched the web". */
      title: string;
      kind: "read" | "edit" | "delete" | "move" | "search" | "run" | "think" | "fetch" | "thirdeye" | "other";
      status: "running" | "done" | "failed";
      input: string;
      output: string;
      /** Changed files, as unified text. */
      diffs: { path: string; before: string; after: string }[];
    }
  | { type: "plan"; id: string; steps: { text: string; status: "todo" | "doing" | "done" }[] }
  | {
      type: "permission";
      id: string;
      title: string;
      detail: string;
      options: { id: string; label: string; kind: "allow_once" | "allow_always" | "reject_once" | "reject_always" }[];
      /** The chosen option id, or null while it waits. "gone" when the turn ended first. */
      answer: string | null;
    }
  | { type: "change"; id: string; activity: Activity };

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  at: string;
  /** Model that wrote it. */
  model: string;
  parts: ChatPart[];
  /** Why it stopped early, in plain words. "" when fine. */
  error: string;
}

/** What the owner is looking at, sent with each message from the small box so "this" means something. */
export interface ChatContext {
  page: string;
  /** Plain words: "To-dos, board view, grouped by project". */
  label?: string;
  todo_id?: string;
  note_path?: string;
  tool_id?: string;
  /** What is on screen, top to bottom. At most 40. */
  visible?: { kind: "todo" | "note" | "capture" | "finding" | "item"; id: string; title: string }[];
}

export interface ChatSend {
  text: string;
  files?: string[];
  context?: ChatContext;
  /** These three also become the session's setting. */
  model?: string;
  effort?: string;
  access?: AccessMode;
}

export type ChatEvent =
  /** A part is new or changed as a whole. */
  | { type: "part"; session_id: string; message_id: string; part: ChatPart }
  /** More text for a text or thinking part. */
  | { type: "delta"; session_id: string; message_id: string; part_id: string; text: string }
  | { type: "message"; session_id: string; message: ChatMessage }
  | { type: "done"; session_id: string; message_id: string; error: string }
  | { type: "session"; session: ChatSession }
  | { type: "gone"; session_id: string };

export interface ChatSearchHit {
  session_id: string;
  title: string;
  message_id: string;
  excerpt: string;
  at: string;
}
