import type { Way, WaySignIn } from "@thirdeye/tool-sdk";

/** What the mail server part answers to its page. Mail is only ever read and marked as read. Nothing is sent, moved or deleted. */
export interface Methods {
  accounts(): Account[];
  /** Works out the mail server and the words to show for an address, without connecting. */
  "accounts.guess"(input: { address: string }): Provider;
  /** Tries to sign in, then saves it (password in ctx.secrets) and starts the first look. */
  "accounts.add"(input: { address: string; password: string; name?: string; host?: string; port?: number; username?: string }): Account;
  /** Mail accounts in apps the owner connected (Gmail, Outlook… through Composio), not used here yet. */
  ways(): Way[];
  "accounts.addWay"(input: { way: string }): Account | WaySignIn;
  "accounts.update"(input: { id: string; name?: string; color?: string; password?: string; on?: boolean }): Account;
  "accounts.remove"(input: { id: string }): void;
  /** The latest brief. `accounts` = only these. null = none was made yet. */
  brief(input?: { accounts?: string[] }): Brief | null;
  /** Looks for new mail and makes a new brief. Emits "progress" and "brief". */
  refresh(): void;
  /** One mail in full, as safe HTML (no scripts, no remote pictures unless `pictures`) and as plain text. */
  mail(input: { id: string; pictures?: boolean }): FullMail;
  /** Marks as read in the mailbox too. Returns what changed, so the page can undo it with `unread`. */
  read(input: { ids: string[] }): string[];
  unread(input: { ids: string[] }): string[];
  search(input: { q: string; accounts?: string[] }): Mail[];
  /** Earlier briefs, newest first. */
  history(): { id: string; at: string; headline: string }[];
}
/** ctx.emit: "brief" (Brief), "progress" (Progress), "accounts" (Account[]) */
export interface Progress { step: "connecting" | "reading" | "sorting" | "done"; done: number; total: number; text: string }

export interface Provider {
  id: "gmail" | "outlook" | "icloud" | "yahoo" | "fastmail" | "zoho" | "proton" | "other";
  name: string;
  host: string;
  port: number;
  /** "app-password": it needs a password made for this app. `link` opens the page where that is done, `steps` say how. */
  sign_in: "password" | "app-password" | "not-possible";
  steps: string[];
  link: string;
  /** Only for "not-possible": why, and what to do instead. */
  note: string;
}
export interface Account { id: string; name: string; address: string; provider: Provider["id"]; /** "" = its own sign-in. Otherwise the app it goes through: "Composio, Work". */ through: string; color: string; on: boolean; unread: number; state: "ok" | "looking" | "problem"; problem: string; checked: string }

export interface Person { name: string; address: string; /** Domain of a company, for its logo. */ domain: string }
export interface Mail {
  id: string; account_id: string; from: Person; subject: string; preview: string; at: string; unread: boolean; files: number;
  /** One line in plain words: what it is about. */
  line: string;
  /** What it wants from the owner, if anything. */
  needs: "" | "reply" | "pay" | "decide" | "do" | "know";
  /** A day in the mail that matters (due, event), YYYY-MM-DD. */
  day: string;
  /** Sign-in codes are shown big for ten minutes. */
  code: string;
  /** The to-do that already covers it. */
  todo_id: string;
}
export interface Group {
  id: string;
  kind: "people" | "work" | "money" | "orders" | "travel" | "security" | "news" | "other";
  title: string;
  /** Brief: one or two lines. */
  line: string;
  /** Detail: Markdown with the important parts only. */
  detail: string;
  mails: Mail[];
}
export interface Brief {
  id: string; at: string; since: string;
  /** Under 60 characters. The whole thing at a glance: "Two people are waiting, the rest is noise". */
  headline: string;
  /** Two or three sentences. */
  text: string;
  /** Wants something from the owner, most important first. Also inside their groups. */
  needs: Mail[];
  groups: Group[];
  counts: { new: number; unread: number; people: number; noise: number };
}
export interface FullMail extends Mail { to: Person[]; html: string; text: string; attachments: { name: string; size: number; type: string }[]; remote_pictures: boolean }
