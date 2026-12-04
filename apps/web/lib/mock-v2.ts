// Mock data and behaviour for version 2: memory, activity, heartbeat, files and a small pretend agent.
import type {
  Activity,
  ChatContext,
  Heartbeat,
  MailAccount,
  HeartbeatFinding,
  HeartbeatRun,
  MemoryGraph,
  MemoryLink,
  MemoryNode,
  MemoryNote,
  Todo,
} from "@thirdeye/contract";
import { guessArt } from "./cover";

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();
const newId = () => crypto.randomUUID();

interface Note {
  content: string;
  updated: string;
}

export interface MockV2 {
  notes: Record<string, Note>;
  activity: (Activity & { undo?: () => void })[];
  runs: HeartbeatRun[];
  files: Map<string, { mime: string; data: string }>;
  mail: MailAccount[];
}

const NOTES: [string, number, string][] = [
  ["10-me/about-me.md", 30, "# About me\n\n- Lives in Karachi, works late evenings\n- Runs [[Northwind Studio]] with [[Sara]]\n- Forgets context fast, so every to-do needs the **why**\n\n## How I like things\n\nShort words. Bottom line first. See [[Rules for my agents]]."],
  ["10-me/rules.md", 5, "# Rules for my agents\n\nEvery agent reads this before doing anything.\n\n## Links\n\nIf I give a link:\n\n1. Title is the page title, or *Read this page: link*\n2. If you can read the page, put its summary in the description\n3. If it connects to something in my memory, add it as a reference\n\n## Daily\n\n- [x] Clear the inbox before lunch\n- [ ] Walk for 20 minutes\n- [ ] Plan tomorrow in three lines"],
  ["10-me/people/Sara.md", 52, "# Sara\n\nCo-runs [[Northwind Studio]]. Prefers voice notes over long texts.\n\nBirthday: 18 December"],
  ["10-me/people/Bilal.md", 190, "# Bilal\n\nAccountant. Needs receipts by the 5th. Works with [[Northwind Studio]]."],
  ["20-brain/projects/Northwind Studio.md", 9, "# Northwind Studio\n\nstatus:: active\n\n## Goal\n\nThree steady clients by March.\n\n## Next step\n\nSend the new price list, based on [[Pricing a service]].\n\n## Open questions\n\n- Do we keep the hourly option?\n- Who signs off the [[Website relaunch]]?"],
  ["20-brain/projects/Website relaunch.md", 3, "# Website relaunch\n\nFor [[Northwind Studio]].\n\n- [x] New home page\n- [x] Case studies\n- [ ] Redirects for old links\n- [ ] Tell [[Sara]] before going live\n\n> Old links bring about a third of the visits, so redirects come first."],
  ["20-brain/projects/Exam prep.md", 70, "# Exam prep\n\nMidterm starts in two weeks.\n\n| Week | Topic |\n|---|---|\n| 1 | Databases |\n| 2 | Networks |\n\nUse [[Spaced repetition]]."],
  ["20-brain/decisions.md", 100, "# Decisions\n\n- **Nov 21**: one price list, three tiers. Why: [[Pricing a service]]\n- **Nov 12**: stop the weekly report, nobody reads it"],
  ["30-library/Pricing a service.md", 26, "# Pricing a service\n\nFrom a video saved last week.\n\n- Price on **value**, not hours\n- Offer three tiers and anchor with the highest\n\nUsed in [[Northwind Studio]]."],
  ["30-library/Spaced repetition.md", 120, "# Spaced repetition\n\nReview after 1, 3, 7 and 21 days. Works best with questions, not re-reading.\n\nLinks: [[Sleep basics]]"],
  ["30-library/Sleep basics.md", 140, "# Sleep basics\n\nSame wake time every day matters more than the bedtime."],
  ["00-inbox/Voice note ideas.md", 14, "# Voice note ideas\n\n- A weekly review every Sunday evening\n- Turn client questions into posts for [[Northwind Studio]]"],
];

export function seedV2(todos: Todo[]): MockV2 {
  const find = (word: string) => todos.find((t) => t.title.toLowerCase().includes(word))?.id ?? null;
  const finding = (f: Omit<HeartbeatFinding, "id" | "state" | "url">): HeartbeatFinding => ({ id: newId(), state: "new", url: "", ...f });
  return {
    notes: Object.fromEntries(NOTES.map(([path, hours, content]) => [path, { content, updated: ago(hours) }])),
    activity: [
      { id: newId(), at: ago(1.2), actor: "heartbeat", kind: "todo", action: "add", title: "Added “Send receipts to Bilal”", ref: find("receipts") ?? "", can_undo: false, undone_at: null },
      { id: newId(), at: ago(3), actor: "brain", kind: "memory", action: "update", title: "Updated Website relaunch", ref: "20-brain/projects/Website relaunch.md", can_undo: false, undone_at: null },
      { id: newId(), at: ago(5), actor: "external", kind: "memory", action: "update", title: "Claude edited Rules for my agents", ref: "10-me/rules.md", can_undo: false, undone_at: null },
    ],
    runs: [
      {
        id: newId(),
        started_at: ago(1.3),
        finished_at: ago(1.2),
        status: "done",
        trigger: "schedule",
        summary: "Checked 14 emails, 3 unread chats and 12 notes.",
        error: "",
        findings: [
          finding({ source: "email", title: "Bilal needs the receipts by Saturday", detail: "He asked twice. I added a to-do with a reminder.", todo_id: find("receipts") }),
          finding({ source: "chats", title: "You never read the answer about redirects", detail: "Claude finished yesterday and asked one question: keep the old blog links?", todo_id: find("redirects") }),
          finding({ source: "memory", title: "Sara’s birthday is in two weeks", detail: "From your note on Sara. Nothing is planned yet.", todo_id: null }),
        ],
      },
    ],
    files: new Map(),
    mail: [{ id: newId(), label: "Work", email: "alex@northwind.example", host: "mail.northwind.example", port: 993, username: "alex@northwind.example", status: "ok", error: "", last_checked: ago(1.2) }],
  };
}

const titleOf = (path: string, content: string) =>
  /^#\s+(.+)$/m.exec(content)?.[1]?.trim() ?? path.split("/").at(-1)!.replace(/\.md$/, "");

/** Short stand-in for a content hash. */
function hash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(16);
}

const base = (path: string) => path.split("/").at(-1)!.replace(/\.md$/, "").toLowerCase();

function linksIn(state: MockV2, content: string): string[] {
  return [...content.matchAll(/\[\[([^\]|#]+)/g)].flatMap(([, name]) => {
    const wanted = name!.trim().toLowerCase();
    const path = Object.keys(state.notes).find(
      (p) => base(p) === wanted || p.toLowerCase() === `${wanted}.md` || titleOf(p, state.notes[p]!.content).toLowerCase() === wanted,
    );
    return path ? [path] : [];
  });
}

const excerptAround = (content: string, needle: string) => {
  const line = content.split("\n").find((l) => l.toLowerCase().includes(needle.toLowerCase())) ?? content.split("\n").find((l) => l && !l.startsWith("#")) ?? "";
  return line.replace(/[#*>[\]]/g, "").trim().slice(0, 140);
};

export function memoryNote(state: MockV2, path: string): MemoryNote | null {
  const note = state.notes[path];
  if (!note) return null;
  const title = titleOf(path, note.content);
  const backlinks: MemoryLink[] = Object.entries(state.notes)
    .filter(([p, n]) => p !== path && linksIn(state, n.content).includes(path))
    .map(([p, n]) => ({ path: p, title: titleOf(p, n.content), excerpt: excerptAround(n.content, base(path)) }));
  return { path, title, content: note.content, hash: hash(note.content), updated: note.updated, backlinks };
}

function tree(state: MockV2): MemoryNode[] {
  const nodes = new Map<string, MemoryNode>();
  for (const [path, note] of Object.entries(state.notes)) {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) {
      const folder = parts.slice(0, i).join("/");
      const existing = nodes.get(folder);
      if (!existing || existing.updated < note.updated) {
        nodes.set(folder, { path: folder, name: parts[i - 1]!, kind: "folder", updated: note.updated });
      }
    }
    nodes.set(path, { path, name: parts.at(-1)!.replace(/\.md$/, ""), kind: "note", updated: note.updated });
  }
  return [...nodes.values()].sort((a, b) => a.path.localeCompare(b.path));
}

function graph(state: MockV2): MemoryGraph {
  const edges = new Map<string, [string, string]>();
  for (const [path, note] of Object.entries(state.notes)) {
    for (const to of linksIn(state, note.content)) {
      if (to !== path) edges.set([path, to].sort().join("|"), [path, to]);
    }
  }
  const count = (p: string) => [...edges.values()].filter((e) => e.includes(p)).length;
  return {
    nodes: Object.entries(state.notes).map(([path, n]) => ({ path, title: titleOf(path, n.content), links: count(path) })),
    edges: [...edges.values()],
  };
}

const json = (data: unknown, status = 200) => Response.json(data, { status });
const fail = (status: number, error: string) => json({ error }, status);

export async function memoryRoute(state: MockV2, method: string, a: string | undefined, query: URLSearchParams, body: Record<string, unknown>) {
  const path = query.get("path") ?? "";
  if (method === "GET" && a === "tree") return json(tree(state));
  if (method === "GET" && a === "graph") return json(graph(state));
  if (method === "GET" && a === "search") {
    const q = (query.get("q") ?? "").trim().toLowerCase();
    if (!q) return json([]);
    return json(
      Object.entries(state.notes)
        .filter(([p, n]) => p.toLowerCase().includes(q) || n.content.toLowerCase().includes(q))
        .map(([p, n]) => ({ path: p, title: titleOf(p, n.content), excerpt: excerptAround(n.content, q) })),
    );
  }
  if (a === "note") {
    if (method === "GET") {
      const note = memoryNote(state, path);
      return note ? json(note) : fail(404, "Note not found");
    }
    if (method === "PUT") {
      const target = String(body.path ?? "");
      if (!/^[^/].*\.md$/.test(target) || target.includes("..")) return fail(400, "path must be a .md file in the vault");
      const existing = memoryNote(state, target);
      if (body.base_hash && existing && existing.hash !== body.base_hash) return json({ error: "This note changed since you opened it", current: existing }, 409);
      state.notes[target] = { content: String(body.content ?? ""), updated: new Date().toISOString() };
      return json(memoryNote(state, target));
    }
    if (method === "DELETE") {
      if (!state.notes[path]) return fail(404, "Note not found");
      delete state.notes[path];
      return json({ ok: true });
    }
  }
  if (method === "POST" && a === "move") {
    const from = String(body.from ?? "");
    const to = String(body.to ?? "");
    const note = state.notes[from];
    if (!note) return fail(404, "Note not found");
    if (state.notes[to]) return fail(409, "A note with that name already exists");
    delete state.notes[from];
    state.notes[to] = note;
    return json(memoryNote(state, to));
  }
  if (method === "GET" && a === "history") {
    const note = state.notes[path];
    return json(note ? [{ id: "1", at: note.updated, author: "brain", message: "Updated" }, { id: "0", at: ago(300), author: "me", message: "Created" }] : []);
  }
  if (method === "POST" && a === "restore") {
    const note = memoryNote(state, String(body.path ?? ""));
    return note ? json(note) : fail(404, "Note not found");
  }
  return fail(404, "Not found");
}

export function log(state: MockV2, entry: Pick<Activity, "kind" | "action" | "title" | "ref"> & { actor?: Activity["actor"]; undo: () => void }): Activity {
  const item = { id: newId(), at: new Date().toISOString(), actor: entry.actor ?? ("brain" as const), can_undo: true, undone_at: null, ...entry };
  state.activity.unshift(item);
  return publicActivity(item);
}

export const publicActivity = ({ undo: _undo, ...rest }: Activity & { undo?: () => void }): Activity => rest;

export function nextRun(times: string[], now = new Date()): string | null {
  // Karachi has no daylight saving, so a fixed offset is enough for the mock.
  const options = times.flatMap((time) => {
    const [h, m] = time.split(":").map(Number);
    if (h === undefined || m === undefined || Number.isNaN(h + m)) return [];
    const local = new Date(now.getTime() + 5 * HOUR);
    const at = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), h, m) - 5 * HOUR;
    return [at > now.getTime() ? at : at + 24 * HOUR];
  });
  return options.length ? new Date(Math.min(...options)).toISOString() : null;
}

export function heartbeat(state: MockV2, enabled: boolean, times: string[]): Heartbeat {
  return { next_run: enabled ? nextRun(times) : null, runs: state.runs.slice(0, 10) };
}

export interface AgentWorld {
  v2: MockV2;
  todos: Todo[];
  create: (fields: Partial<Todo> & Pick<Todo, "title">) => Todo;
  remove: (id: string) => void;
}

/** A pretend agent: enough to show what the real one does with the same request. */
export function mockAgent(text: string, context: ChatContext | undefined, world: AgentWorld): { tools: string[]; reply: string; changes: Activity[] } {
  const { v2, todos } = world;
  const clean = text.trim().replace(/\s+/g, " ");
  const open = todos.filter((t) => t.status === "open");
  const named = (words: string) =>
    open.find((t) => words.split(" ").filter((w) => w.length > 3).some((w) => t.title.toLowerCase().includes(w.toLowerCase())));

  const finish = /^(?:i )?(?:finished|done with|complete[d]?|mark)\s+(.+?)(?:\s+(?:as )?done)?$/i.exec(clean);
  const done = finish && (named(finish[1]!) ?? todos.find((t) => t.id === context?.todo_id));
  if (done) {
    done.status = "done";
    done.done_at = new Date().toISOString();
    const undo = () => Object.assign(done, { status: "open", done_at: null });
    return {
      tools: ["todo_list", "todo_complete"],
      reply: "Nice. That one is off your list.",
      changes: [log(v2, { kind: "todo", action: "complete", title: `Finished “${done.title}”`, ref: done.id, undo })],
    };
  }

  if (/^(what|which|how|plan|show|did i|summar|where|who|why)\b/i.test(clean)) {
    const top = open.filter((t) => t.due_at && !t.repeat).slice(0, 3);
    return {
      tools: ["now", "todo_list", "memory_search"],
      reply: `Here is what matters most:\n\n${top.map((t, i) => `${i + 1}. **${t.title}**${t.gist ? `: ${t.gist}` : ""}`).join("\n")}\n\nI'd start with the first one. Want me to move the rest to tomorrow?`,
      changes: [],
    };
  }

  const note = context?.note_path ? v2.notes[context.note_path] : undefined;
  if (context?.page === "memory" && context.note_path && note) {
    const before = note.content;
    const line = clean.replace(/^(add|note|remember|write)( that| down)?:?\s*/i, "");
    note.content = `${before.trimEnd()}\n- ${line.charAt(0).toUpperCase()}${line.slice(1)}\n`;
    note.updated = new Date().toISOString();
    return {
      tools: ["memory_read", "memory_append"],
      reply: "Added to this note.",
      changes: [log(v2, { kind: "memory", action: "update", title: `Updated ${titleOf(context.note_path, before)}`, ref: context.note_path, undo: () => void (note.content = before) })],
    };
  }

  const url = /https?:\/\/\S+/.exec(clean)?.[0];
  const words = clean.replace(/^(please |plz )?(add|create|make|new)( a| an)?( to-?dos?| task| reminder)?( to| for| that| about)?:?\s*/i, "").replace(/^remind me to\s+/i, "").trim();
  const subject = words || "New to-do";
  const title = url ? `Read this page: ${new URL(url).hostname.replace(/^www\./, "")}` : subject.charAt(0).toUpperCase() + subject.slice(1);
  const art = guessArt(title);
  const related = Object.entries(v2.notes).find(([p]) => subject.toLowerCase().split(" ").some((w) => w.length > 4 && base(p).includes(w)));
  const created = world.create({
    title,
    gist: url ? "You saved this link to read later." : `You asked for this ${context?.page === "todos" ? "on the to-do page" : "just now"}.`,
    description: [url ?? "", related ? `Related: [[${titleOf(related[0], related[1].content)}]]` : ""].filter(Boolean).join("\n\n"),
    cover: art ? `art:${art}` : "",
    source: "brain",
  });
  return {
    tools: ["memory_search", "todo_add"],
    reply: `Done. I added it${related ? " and linked the note it belongs to" : ""}.`,
    changes: [log(v2, { kind: "todo", action: "add", title: `Added “${created.title}”`, ref: created.id, undo: () => world.remove(created.id) })],
  };
}
