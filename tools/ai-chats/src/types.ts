/** Loose ends: chats with AI apps that were never read or never finished. It only reads the files those apps keep on this computer. */
export interface Methods {
  /** Apps whose chats can be found here, also the ones that are off. */
  apps(): App[];
  "apps.set"(input: { id: string; on: boolean }): App[];
  ends(): Ends;
  refresh(): void;
  /** The last part of the chat. */
  chat(input: { id: string }): { end: End; messages: { role: "you" | "ai"; text: string; at: string }[] };
  /** "done" and "later" hide it until something new happens in that chat. */
  set(input: { id: string; state: "open" | "done" | "later"; until?: string }): End;
  /** Text to continue it: how far it got and what is left. Goes into a new chat here or on the clipboard. */
  handover(input: { id: string }): { text: string };
}
/** ctx.emit: "ends" (Ends), "progress" ({done, total, text}) */
export interface App { id: "claude-code" | "codex" | "t3-code" | "opencode" | "cursor" | "gemini" | "antigravity" | "grok" | "thirdeye"; name: string; logo: string; found: boolean; on: boolean; chats: number; where: string }
export interface End {
  id: string; app: App["id"]; title: string; project: string; at: string;
  /** asks: it waits for an answer. unread: it finished and nobody looked. stopped: it broke off halfway. plan: promised next steps were never done. */
  why: "asks" | "unread" | "stopped" | "plan";
  /** One line: what is left. */
  line: string;
  /** Where it stands, two or three sentences. */
  detail: string;
  /** The question it asked, word for word. */
  question: string;
  weight: 1 | 2 | 3;
  state: "open" | "done" | "later"; until: string;
  /** Opens that app at this chat, when the app can do that. */
  link: string;
  /** The computer it is on, when it isn't the one 3rdEye runs on. */
  computer?: string;
}
export interface Ends { at: string; headline: string; ends: End[]; counts: Record<End["why"], number>; checked: number }
