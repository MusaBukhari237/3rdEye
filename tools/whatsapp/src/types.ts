/** WhatsApp, read-only. Nothing is ever sent, and chats are not marked as read unless the owner asks. */
export interface Methods {
  accounts(): Account[];
  /** Starts linking a phone. The codes to scan arrive with "link" events until it is linked or stopped. */
  "link.start"(input: { name?: string }): { id: string };
  "link.stop"(input: { id: string }): void;
  "accounts.update"(input: { id: string; name?: string; color?: string; on?: boolean; ai?: AiAccess }): Account;
  /** Signs out on the phone too and forgets its messages. */
  "accounts.remove"(input: { id: string }): void;
  brief(input?: { accounts?: string[] }): Brief | null;
  refresh(): void;
  /** hidden: only the chats kept private. */
  chats(input: { accounts?: string[]; q?: string; unread?: boolean; hidden?: boolean }): Chat[];
  /** Newest last. `before` = a message id, for older ones. */
  messages(input: { chat_id: string; before?: string }): { chat: Chat; messages: Message[]; more: boolean };
  /** Downloads a picture, voice note, video or file. The url works in the page. */
  media(input: { chat_id: string; message_id: string }): { url: string };
  /** The words of a voice note, with ctx.ai.hear. Kept after the first time. */
  hear(input: { chat_id: string; message_id: string }): { text: string };
  /** Never look at this chat, for privacy. */
  hide(input: { chat_id: string; hidden: boolean }): Chat;
  read(input: { chat_ids: string[] }): void;
}
/** ctx.emit: "link" (Link), "accounts" (Account[]), "brief" (Brief), "message" ({chat_id}), "progress" (Progress) */
export interface Link { id: string; state: "waiting" | "scanned" | "linked" | "expired" | "failed"; /** What the picture says. Draw it as a QR code. */ qr: string; problem: string; account_id: string }
export interface Progress { step: "reading" | "listening" | "sorting" | "done"; done: number; total: number; text: string }
/** What AIs may do with this number: nothing, read, or read and send (each message is asked first). */
export type AiAccess = "off" | "read" | "send";
export interface Account { id: string; name: string; phone: string; color: string; on: boolean; unread: number; state: "ok" | "connecting" | "signed-out" | "problem"; problem: string; seen: string; ai?: AiAccess }
export interface Chat { id: string; account_id: string; name: string; group: boolean; picture: string; last: string; last_at: string; unread: number; muted: boolean; hidden: boolean; mentioned: boolean }
export interface Message {
  id: string; at: string; mine: boolean; from: string;
  kind: "text" | "voice" | "image" | "video" | "file" | "sticker" | "place" | "contact" | "poll" | "call" | "note";
  text: string;
  /** Voice: the words once heard. */
  heard: string;
  seconds: number; file: string; quote: { from: string; text: string } | null; reactions: string[]; deleted: boolean;
}
export interface Talk {
  chat: Chat;
  /** Glance and Brief: what happened, one or two lines. */
  line: string;
  /** Detail: Markdown, the important parts. */
  detail: string;
  needs: "" | "reply" | "pay" | "decide" | "do" | "know";
  /** Exact words worth seeing, newest last, at most 4. */
  quotes: { from: string; text: string; at: string; mine: boolean; voice: boolean }[];
  day: string;
  todo_id: string;
  /** What it found when it compared the chat with to-dos and memory: "You already have a to-do for this". */
  known: string;
}
export interface Brief {
  id: string; at: string; since: string; headline: string; text: string;
  needs: Talk[];
  /** Everyone else worth a line. */
  talks: Talk[];
  groups: Talk[];
  counts: { chats: number; messages: number; voice: number; people_waiting: number };
}
