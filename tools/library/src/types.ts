/** What the Library's server part answers to its page. */
export interface Methods {
  /** 40 at a time, newest first. Without the full text. */
  list(input?: { page?: number }): { page: number; more: boolean; rows: Item[] };
  /** One item with its text. */
  read(input: { id: string }): Item | null;
  add(input: { links: string }): Item[];
  retry(input: { id: string }): { ok: true };
  /** Takes it out of the Library. Its note stays in the memory. */
  remove(input: { id: string }): Item;
  /** Puts back what was just removed. */
  restore(input: { item: Item }): void;
  ask(input: { question: string }): { answer: string; sources: { title: string; url: string }[] };
  /** Three saved ideas that weren't seen for longest. */
  recall(): Item[];
  recalled(input: { id: string }): void;
  /** Sites that need the owner to be signed in. */
  sessions(): { site: string; active: boolean; problem: boolean }[];
  /** `cookies`: a cookies.txt export. `url`: a link that needs the sign-in, to test it. */
  setSession(input: { site: string; cookies: string; url: string }): { ok: true };
  clearSession(input: { site: string }): { ok: true };
}
/** ctx.emit: "changed" */
export interface Item {
  id: string;
  url: string;
  state: "queued" | "reading" | "filing" | "saved" | "failed";
  added: string;
  recalled?: string;
  error?: string;
  source?: { title: string; site: string; author: string; text?: string; coverage: string; /** What couldn't be read. */ limitation: string };
  card?: { summary: string; topic: string; ideas: string[]; evidence: string; /** How the owner could use it. */ use: string; quotes: string[] };
  /** Path of its note in the memory. */
  note?: string;
}
