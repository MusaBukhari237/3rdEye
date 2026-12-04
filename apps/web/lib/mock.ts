// In-memory mock of the whole REST contract (docs/ARCHITECTURE.md), used when API_URL is unset in dev.
// Everything resets when the dev server restarts.
import type {
  AgentName,
  Capture,
  ChatContext,
  ChatEvent,
  ChatMessage,
  ChatSession,
  LibraryItem,
  LibraryStatus,
  LibraryTreeNode,
  Platform,
  ProvidersResponse,
  Settings,
  Today,
  Todo,
} from "@thirdeye/contract";
import { heartbeat, log, memoryRoute, mockAgent, type MockV2, publicActivity, seedV2 } from "./mock-v2";
import { nextDay } from "./repeat";
import { addDays, atTime, dayKey, safeTimeZone, wallTime } from "./time";

/** Delays, in ms. Tests shorten them. */
export const mockTiming = { libraryStep: 4000, chatChunk: 60, oauth: 2500 };

type MockLibraryItem = LibraryItem & { startedAt: number | null; willFail: boolean };

interface MockState {
  todos: Todo[];
  captures: Capture[];
  library: MockLibraryItem[];
  settings: Settings;
  providers: ProvidersResponse;
  sessions: ChatSession[];
  messages: Record<string, ChatMessage[]>;
  listeners: Set<(event: ChatEvent) => void>;
  subscriptions: unknown[];
  v2: MockV2;
}

const iso = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const newId = () => crypto.randomUUID();

function todo(fields: Partial<Todo> & Pick<Todo, "title">): Todo {
  return {
    id: newId(),
    gist: "",
    description: "",
    project: "",
    status: "open",
    stage: "todo",
    cover: "",
    steps: [],
    repeat: null,
    series_id: null,
    priority: 0,
    due_at: null,
    remind_at: null,
    reminded_at: null,
    source: "me",
    created_at: iso(-2 * DAY),
    updated_at: iso(-DAY),
    done_at: null,
    ...fields,
  };
}

function libraryItem(fields: Partial<MockLibraryItem> & Pick<LibraryItem, "url">): MockLibraryItem {
  return {
    id: newId(),
    title: "",
    status: "done",
    platform: platformOf(fields.url),
    department: "",
    category: "",
    topic: "",
    summary: "",
    note_path: "",
    error: "",
    created_at: iso(-DAY),
    updated_at: iso(-DAY),
    startedAt: null,
    willFail: false,
    ...fields,
  };
}

function platformOf(url: string): Platform {
  if (/youtube\.com|youtu\.be/i.test(url)) return "youtube";
  if (/instagram\.com/i.test(url)) return "instagram";
  if (/tiktok\.com/i.test(url)) return "tiktok";
  if (/\.pdf($|\?)/i.test(url)) return "pdf";
  return "web";
}

function seed(): MockState {
  const tz = "Asia/Karachi";
  const today = dayKey(new Date(), tz);
  const endOfToday = atTime(today, 23, 59, tz).toISOString();
  const tomorrowMorning = atTime(addDays(today, 1), 9, 0, tz).toISOString();
  const sessionId = newId();
  const on = (days: number, hour: number, minute = 0) => atTime(addDays(today, days), hour, minute, tz).toISOString();

  /** A repeating to-do with its history: one finished row per day in `days`, and today's (or the next) open row. */
  const routine = (title: string, fields: Partial<Todo>, hour: number, days: number[]) => {
    const series_id = newId();
    const shared = { ...fields, title, repeat: "daily", series_id };
    return [
      todo({ ...shared, due_at: on(days.includes(0) ? 1 : 0, hour) }),
      ...days.map((d) => todo({ ...shared, status: "done", due_at: on(-d, hour), done_at: d === 0 ? iso(-HOUR) : on(-d, hour, 20) })),
    ];
  };
  const finished = (title: string, project: string, days: number) =>
    todo({ title, project, status: "done", done_at: days === 0 ? iso(-2 * HOUR) : on(-days, 16) });

  const todos: Todo[] = [
    todo({
      title: "Pay the internet bill",
      gist: "Third notice. They cut the line on Monday.",
      project: "Home",
      priority: 3,
      due_at: iso(-DAY),
      cover: "art:bill",
      description: "Account number is on the **last invoice**.\n\n- Pay online\n- Save the receipt for [[Bilal]]",
    }),
    todo({
      title: "Set up redirects for the old website",
      gist: "A third of visits come from old links. They break when the new site goes live.",
      project: "Northwind Studio",
      priority: 3,
      stage: "doing",
      due_at: endOfToday,
      cover: "art:server",
      source: "brain",
      steps: [
        { text: "Export the old link list", done: true },
        { text: "Match each one to a new page", done: true },
        { text: "Test the top 20", done: false },
        { text: "Tell Sara", done: false },
      ],
      description: "Part of [[Website relaunch]].\n\nClaude asked one thing yesterday: do we keep the old blog links?",
    }),
    todo({
      title: "Send receipts to Bilal",
      gist: "Your accountant asked twice by email. He closes the month on Saturday.",
      project: "Northwind Studio",
      priority: 2,
      due_at: on(1, 17),
      remind_at: on(1, 11),
      cover: "art:document",
      source: "job",
      description: "From an email by **Bilal**, yesterday: “Need November receipts before the 5th.”\n\nSee [[Bilal]].",
    }),
    todo({
      title: "Reply to the design feedback",
      gist: "The client likes version 2 but wants a calmer blue.",
      project: "Northwind Studio",
      priority: 2,
      due_at: endOfToday,
      cover: "art:design",
      source: "brain",
    }),
    todo({
      title: "Read this page: How we cut onboarding from 9 steps to 3",
      gist: "Fits your question about the sign-up form on the new site.",
      project: "Learning",
      cover: "art:reading",
      source: "library",
      description: "https://example.com/onboarding\n\n**Summary:** they removed every field that could be asked later. Sign-ups went up by a fifth.\n\nRelated: [[Website relaunch]]",
    }),
    todo({
      title: "Book the dentist",
      gist: "The tooth on the left side, since last month.",
      project: "Personal",
      remind_at: tomorrowMorning,
      due_at: atTime(addDays(today, 3), 23, 59, tz).toISOString(),
      cover: "art:health",
    }),
    todo({
      title: "Send the new price list",
      gist: "Three tiers, no hourly option. Waiting for Sara’s OK.",
      project: "Northwind Studio",
      priority: 2,
      stage: "waiting",
      due_at: on(4, 12),
      cover: "art:money",
      description: "Built on [[Pricing a service]].",
      steps: [
        { text: "Write the three tiers", done: true },
        { text: "Sara checks it", done: false },
        { text: "Send to old clients", done: false },
      ],
    }),
    todo({ title: "Revise databases, chapter 4 and 5", gist: "Midterm is in two weeks. This is the part you skipped.", project: "Study", priority: 2, due_at: on(2, 20), cover: "art:study", steps: [{ text: "Chapter 4", done: true }, { text: "Chapter 5", done: false }] }),
    todo({ title: "Renew the studio domain", gist: "Expires on the 20th. Email stops working if it lapses.", project: "Northwind Studio", priority: 1, due_at: on(9, 12), cover: "art:security" }),
    todo({ title: "Plan something for Sara’s birthday", gist: "18 December. She liked the pottery place.", project: "Personal", due_at: on(12, 12), cover: "art:people" }),
    todo({ title: "Watch the saved video about pricing", gist: "14 minutes. You saved it before writing the price list.", project: "Learning", priority: 1, source: "library", cover: "art:video", description: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" }),
    todo({ title: "Try the weekly review idea", gist: "Your own voice note: every Sunday evening, 15 minutes.", project: "Personal", cover: "art:idea", source: "brain" }),
    ...routine("Clear the inbox", { project: "Personal", cover: "art:email" }, 12, [0, 1, 2, 3, 5, 6]),
    ...routine("Walk for 20 minutes", { project: "Personal", cover: "art:health" }, 18, [1, 2, 4]),
    ...routine("Plan tomorrow in three lines", { project: "Personal", cover: "art:writing" }, 22, [1, 2, 3, 4, 5]),
    finished("Publish the two case studies", "Northwind Studio", 0),
    finished("Order printer paper", "Home", 0),
    finished("Fix the contact form", "Northwind Studio", 1),
    finished("Submit assignment 3", "Study", 2),
    finished("Call the landlord", "Home", 2),
    finished("Draft the home page text", "Northwind Studio", 2),
    finished("Back up the laptop", "Personal", 3),
    finished("Invoice for October", "Northwind Studio", 5),
  ];

  return {
    v2: seedV2(todos),
    todos,
    captures: [
      {
        id: newId(),
        kind: "text",
        content: "Idea: a weekly review every Sunday evening",
        status: "new",
        note: "",
        created_at: iso(-HOUR),
        processed_at: null,
      },
      {
        id: newId(),
        kind: "link",
        content: "https://example.com/article-on-focus",
        status: "new",
        note: "",
        created_at: iso(-4 * HOUR),
        processed_at: null,
      },
      {
        id: newId(),
        kind: "text",
        content: "Remember to renew the domain next month",
        status: "processed",
        note: "Added a to-do with a reminder.",
        created_at: iso(-2 * DAY),
        processed_at: iso(-2 * DAY + HOUR),
      },
    ],
    library: [
      libraryItem({
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        title: "How to price a service",
        department: "Business",
        category: "Sales",
        topic: "Pricing",
        summary: "Price on **value**, not hours.\n\n- Offer three tiers\n- Anchor with the highest one",
        note_path: "30-library/sources/how-to-price-a-service.md",
      }),
      libraryItem({
        url: "https://example.com/sleep-basics",
        title: "Sleep basics",
        department: "Health",
        category: "Habits",
        topic: "Sleep",
        summary: "Same wake time every day matters more than the bedtime.",
        note_path: "30-library/sources/sleep-basics.md",
      }),
      libraryItem({
        url: "https://www.instagram.com/reel/example123/",
        status: "analyzing",
        startedAt: Date.now() - 2 * mockTiming.libraryStep,
        created_at: iso(-60_000),
      }),
      libraryItem({
        url: "https://www.tiktok.com/@someone/video/123",
        status: "failed",
        error: "Download failed: this video needs a login.",
        created_at: iso(-2 * HOUR),
      }),
    ],
    settings: {
      "models.brain": "openai/gpt-6.1-terra",
      "models.hq": "openai/gpt-6.2-sol",
      "models.library": "openai/gpt-6-luna",
      "models.media": "google/gemini-4-hydrogen",
      "models.media_api": "gemini-3.5-flash-lite",
      "models.fallback": "openrouter/openai/gpt-6-luna",
      "media.route": "antigravity",
      timezone: tz,
      "owner.name": "Alex",
      "models.heartbeat": "openai/gpt-6.1-terra",
      "heartbeat.enabled": true,
      "heartbeat.times": ["09:00", "18:00"],
      "heartbeat.sources": ["todos", "memory", "chats", "email"],
      "instagram.cookies": "",
    },
    providers: {
      providers: [
        {
          id: "openai",
          name: "OpenAI",
          connected: true,
          models: [
            { id: "gpt-6.2-sol", name: "GPT-6.2 Sol" },
            { id: "gpt-6.1-terra", name: "GPT-6.1 Terra" },
            { id: "gpt-6-luna", name: "GPT-6 Luna" },
          ],
        },
        { id: "google", name: "Google", connected: false, models: [{ id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" }] },
        { id: "openrouter", name: "OpenRouter", connected: false, models: [{ id: "openai/gpt-6-luna", name: "GPT-6 Luna" }] },
        { id: "anthropic", name: "Anthropic", connected: false, models: [{ id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" }] },
      ],
      auth_methods: {
        openai: [
          { type: "oauth", label: "ChatGPT Plus/Pro login" },
          { type: "api", label: "API key" },
        ],
        google: [
          { type: "oauth", label: "Google login (Antigravity)" },
          { type: "api", label: "Gemini API key" },
        ],
        openrouter: [{ type: "api", label: "API key" }],
        anthropic: [{ type: "api", label: "API key" }],
      },
    },
    sessions: [{ id: sessionId, title: "Plan my week", agent: "brain", updated: iso(-HOUR) }],
    messages: {
      [sessionId]: [
        { id: newId(), role: "user", text: "What is due this week?", parts: [] },
        {
          id: newId(),
          role: "assistant",
          text: "You have **3 open items** with a date:\n\n1. Pay the internet bill (overdue)\n2. Reply to the design feedback\n3. Book dentist appointment",
          parts: [{ type: "tool", tool: "todo_list" }],
        },
      ],
    },
    listeners: new Set(),
    subscriptions: [],
  };
}

const store = globalThis as typeof globalThis & { __thirdeyeMock?: MockState };

function db(): MockState {
  return (store.__thirdeyeMock ??= seed());
}

export function resetMock(): void {
  store.__thirdeyeMock = seed();
}

const json = (data: unknown, status = 200) => Response.json(data, { status });
const fail = (status: number, error: string) => json({ error }, status);

type Body = Record<string, unknown>;

async function readBody(request: Request): Promise<Body> {
  try {
    const parsed: unknown = await request.json();
    return parsed && typeof parsed === "object" ? (parsed as Body) : {};
  } catch {
    return {};
  }
}

const matches = (q: string, ...fields: string[]) => fields.some((f) => f.toLowerCase().includes(q.toLowerCase()));

/** Finishing a repeating to-do makes the next one; reopening it takes that one back. */
function repeatNext(done: Todo): void {
  const state = db();
  if (!done.repeat) return;
  done.series_id ??= done.id;
  const tz = safeTimeZone(state.settings.timezone);
  const day = nextDay(done.repeat, dayKey(new Date(), tz));
  if (!day) return;
  const move = (value: string | null) => {
    if (!value) return null;
    const w = wallTime(new Date(value), tz);
    return atTime(day, w.hour, w.minute, tz).toISOString();
  };
  state.todos.unshift(
    todo({
      ...done,
      id: newId(),
      status: "open",
      stage: "todo",
      done_at: null,
      reminded_at: null,
      steps: done.steps.map((s) => ({ ...s, done: false })),
      due_at: move(done.due_at) ?? atTime(day, 23, 59, tz).toISOString(),
      remind_at: move(done.remind_at),
      created_at: iso(),
      updated_at: iso(),
    }),
  );
}

function repeatBack(reopened: Todo): void {
  const state = db();
  if (!reopened.series_id) return;
  state.todos = state.todos.filter((t) => t === reopened || t.series_id !== reopened.series_id || t.status !== "open");
}

const TODO_FIELDS = [
  "title",
  "gist",
  "stage",
  "cover",
  "steps",
  "repeat",
  "description",
  "project",
  "status",
  "priority",
  "due_at",
  "remind_at",
  "reminded_at",
  "source",
] as const;

function today(): Today {
  const state = db();
  const tz = safeTimeZone(state.settings.timezone);
  const now = Date.now();
  const todayKey = dayKey(new Date(now), tz);
  const open = state.todos.filter((t) => t.status === "open");
  const time = (v: string | null) => (v ? new Date(v).getTime() : Infinity);
  const byDue = (a: Todo, b: Todo) => time(a.due_at) - time(b.due_at);
  return {
    overdue: open.filter((t) => t.due_at && time(t.due_at) < now).sort(byDue),
    today: open
      .filter((t) => t.due_at && time(t.due_at) >= now && dayKey(new Date(t.due_at), tz) === todayKey)
      .sort(byDue),
    upcoming_reminders: open
      .filter((t) => t.remind_at && time(t.remind_at) > now)
      .sort((a, b) => time(a.remind_at) - time(b.remind_at))
      .slice(0, 10),
    new_captures: state.captures.filter((c) => c.status === "new").length,
  };
}

const PIPELINE: LibraryStatus[] = ["queued", "downloading", "analyzing", "filing"];

/** Moves queued items along the pipeline based on how long ago they started. */
function advanceLibrary(): void {
  for (const item of db().library) {
    if (item.startedAt === null || item.status === "done" || item.status === "failed") continue;
    const step = Math.floor((Date.now() - item.startedAt) / mockTiming.libraryStep);
    let next: LibraryStatus = PIPELINE[step] ?? "done";
    if (item.willFail && step >= 2) next = "failed";
    if (next === item.status) continue;
    item.status = next;
    item.updated_at = iso();
    if (next === "failed") item.error = "Mock failure: could not download this link.";
    if (next === "done") {
      item.title ||= `Notes from ${new URL(item.url).hostname.replace(/^www\./, "")}`;
      item.department ||= "Inbox";
      item.category ||= "New";
      item.topic ||= "Unsorted";
      item.summary ||= "This is a mock summary. The real one comes from the media model.";
      item.note_path ||= `30-library/sources/${item.id}.md`;
    }
  }
}

function publicItem({ startedAt: _startedAt, willFail: _willFail, ...item }: MockLibraryItem): LibraryItem {
  return item;
}

function tree(): LibraryTreeNode[] {
  const departments = new Map<string, Map<string, Set<string>>>();
  for (const item of db().library) {
    if (item.status !== "done" || !item.department) continue;
    const categories = departments.get(item.department) ?? new Map<string, Set<string>>();
    departments.set(item.department, categories);
    const topics = categories.get(item.category) ?? new Set<string>();
    categories.set(item.category, topics);
    if (item.topic) topics.add(item.topic);
  }
  return [...departments].sort(([a], [b]) => a.localeCompare(b)).map(([department, categories]) => ({
    department,
    categories: [...categories].map(([category, topics]) => ({ category, topics: [...topics].sort() })),
  }));
}

function emit(event: ChatEvent): void {
  for (const listener of db().listeners) listener(event);
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function reply(session: ChatSession, text: string, context?: ChatContext): Promise<void> {
  const state = db();
  await wait(mockTiming.chatChunk * 8);
  if (!state.messages[session.id]) return;
  const result = mockAgent(text, context, {
    v2: state.v2,
    todos: state.todos,
    create: (fields) => {
      const created = todo({ ...fields, created_at: iso(), updated_at: iso() });
      state.todos.unshift(created);
      return created;
    },
    remove: (id) => void (state.todos = state.todos.filter((t) => t.id !== id)),
  });
  for (const tool of result.tools) {
    emit({ session_id: session.id, type: "tool", text: tool });
    await wait(mockTiming.chatChunk * 6);
  }
  for (const activity of result.changes) emit({ session_id: session.id, type: "change", activity });
  for (const chunk of result.reply.split(/(?<=\s)/)) {
    if (!state.messages[session.id]) return; // deleted while answering
    emit({ session_id: session.id, type: "delta", text: chunk });
    await wait(mockTiming.chatChunk);
  }
  state.messages[session.id]?.push({
    id: newId(),
    role: "assistant",
    text: result.reply,
    parts: result.tools.map((tool) => ({ type: "tool", tool })),
  });
  session.updated = iso();
  emit({ session_id: session.id, type: "done" });
}

function eventStream(signal: AbortSignal): Response {
  const state = db();
  const encoder = new TextEncoder();
  let stop = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          stop();
        }
      };
      const listener = (event: ChatEvent) => send(`data: ${JSON.stringify(event)}\n\n`);
      const heartbeat = setInterval(() => send(": ping\n\n"), 15_000);
      stop = () => {
        clearInterval(heartbeat);
        state.listeners.delete(listener);
      };
      state.listeners.add(listener);
      signal.addEventListener("abort", () => {
        stop();
        try {
          controller.close();
        } catch {
          // already closed
        }
      });
      send("retry: 2000\n\n: connected\n\n");
    },
    cancel: () => stop(),
  });
  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
    },
  });
}

/** path is the part after /api/proxy/, e.g. "todos/123". */
export async function handleMock(request: Request, path: string): Promise<Response> {
  const state = db();
  const method = request.method;
  const query = new URL(request.url).searchParams;
  const [root, a, b, c] = path.split("/").filter(Boolean).map(decodeURIComponent);
  const route = `${method} ${root}`;

  if (route === "GET health" && !a) return json({ ok: true, opencode: true });

  if (root === "todos") {
    if (method === "GET" && !a) {
      const status = query.get("status") ?? "open";
      const q = query.get("q") ?? "";
      const project = query.get("project") ?? "";
      return json(
        state.todos.filter(
          (t) =>
            (status === "all" || t.status === status) &&
            (!q || matches(q, t.title, t.description)) &&
            (!project || t.project === project),
        ),
      );
    }
    if (method === "POST" && !a) {
      const body = await readBody(request);
      const title = typeof body.title === "string" ? body.title.trim() : "";
      if (!title) return fail(400, "title is required");
      const created = todo({
        ...pick<Todo>(body, ["gist", "stage", "cover", "steps", "repeat", "description", "project", "priority", "due_at", "remind_at", "source"]),
        title,
        created_at: iso(),
        updated_at: iso(),
      });
      state.todos.unshift(created);
      return json(created, 201);
    }
    const found = state.todos.find((t) => t.id === a);
    if (!found || b) return fail(404, "To-do not found");
    if (method === "PATCH") {
      const patch = pick<Todo>(await readBody(request), TODO_FIELDS);
      if ("title" in patch && !String(patch.title).trim()) return fail(400, "title is required");
      if ("remind_at" in patch && patch.remind_at !== found.remind_at) found.reminded_at = null;
      const wasDone = found.status === "done";
      Object.assign(found, patch, { updated_at: iso() });
      if (found.status === "done" && !wasDone) {
        found.done_at = iso();
        repeatNext(found);
      }
      if (found.status === "open") {
        found.done_at = null;
        if (wasDone) repeatBack(found);
      }
      return json(found);
    }
    if (method === "DELETE") {
      state.todos = state.todos.filter((t) => t.id !== a);
      return json({ ok: true });
    }
  }

  if (route === "GET today" && !a) return json(today());

  if (root === "captures") {
    if (method === "GET" && !a) {
      const status = query.get("status");
      return json(
        state.captures
          .filter((item) => !status || item.status === status)
          .sort((x, y) => y.created_at.localeCompare(x.created_at)),
      );
    }
    if (method === "POST" && !a) {
      const body = await readBody(request);
      const content = typeof body.content === "string" ? body.content.trim() : "";
      if (!content) return fail(400, "content is required");
      const created: Capture = {
        id: newId(),
        kind: body.kind === "link" ? "link" : "text",
        content,
        status: "new",
        note: "",
        created_at: iso(),
        processed_at: null,
      };
      state.captures.unshift(created);
      return json(created, 201);
    }
    if (method === "PATCH" && a) {
      const found = state.captures.find((item) => item.id === a);
      if (!found) return fail(404, "Capture not found");
      Object.assign(found, pick<Capture>(await readBody(request), ["status", "note"]));
      if (found.status === "processed") found.processed_at ??= iso();
      return json(found);
    }
  }

  if (root === "library") {
    advanceLibrary();
    if (method === "GET" && a === "tree" && !b) return json(tree());
    if (method === "GET" && !a) {
      const status = query.get("status");
      const q = query.get("q") ?? "";
      return json(
        state.library
          .filter((i) => (!status || i.status === status) && (!q || matches(q, i.title, i.summary, i.url)))
          .sort((x, y) => y.created_at.localeCompare(x.created_at))
          .map(publicItem),
      );
    }
    if (method === "POST" && !a) {
      const body = await readBody(request);
      const urls = Array.isArray(body.urls) ? body.urls.filter((u): u is string => typeof u === "string") : [];
      if (!urls.length || !urls.every((u) => URL.canParse(u))) return fail(400, "urls must be a list of links");
      const created = urls.map((url) =>
        libraryItem({
          url,
          status: "queued",
          startedAt: Date.now(),
          willFail: /fail/i.test(url),
          created_at: iso(),
          updated_at: iso(),
        }),
      );
      state.library.unshift(...created);
      return json(created.map(publicItem), 201);
    }
    if (method === "POST" && a && b === "retry") {
      const found = state.library.find((i) => i.id === a);
      if (!found) return fail(404, "Item not found");
      Object.assign(found, { status: "queued", error: "", startedAt: Date.now(), willFail: false, updated_at: iso() });
      return json(publicItem(found));
    }
  }

  if (root === "settings" && !a) {
    if (method === "GET") return json(state.settings);
    if (method === "PUT") {
      Object.assign(state.settings, await readBody(request));
      return json(state.settings);
    }
  }

  if (root === "push") {
    // No real key in mock mode, so the UI falls back to reminders while the page is open.
    if (method === "GET" && a === "vapid-public-key") return json({ key: "" });
    if (method === "POST" && a === "subscribe") {
      state.subscriptions.push(await readBody(request));
      return json({ ok: true });
    }
  }

  if (route === "GET reminders" && a === "due") {
    return json(
      state.todos.filter(
        (t) => t.status === "open" && t.remind_at && !t.reminded_at && new Date(t.remind_at).getTime() <= Date.now(),
      ),
    );
  }

  if (root === "memory") {
    const body = method === "GET" || method === "DELETE" ? {} : await readBody(request);
    return memoryRoute(state.v2, method, a, query, body);
  }

  if (root === "activity") {
    if (method === "GET" && !a) return json(state.v2.activity.slice(0, Number(query.get("limit")) || 50).map(publicActivity));
    const found = state.v2.activity.find((item) => item.id === a);
    if (method !== "POST" || b !== "undo") return fail(404, "Not found");
    if (!found) return fail(404, "Change not found");
    if (!found.undo || found.undone_at) return fail(409, "This can't be undone any more");
    found.undo();
    Object.assign(found, { undone_at: iso(), can_undo: false });
    return json(publicActivity(found));
  }

  if (root === "heartbeat") {
    const times = state.settings["heartbeat.times"];
    if (method === "GET" && !a) return json(heartbeat(state.v2, state.settings["heartbeat.enabled"], times));
    if (method === "POST" && a === "run") {
      if (state.v2.runs.some((r) => r.status === "running")) return fail(409, "It is already running");
      const run = { id: newId(), started_at: iso(), finished_at: null as string | null, status: "running" as "running" | "done", trigger: "manual" as const, summary: "", error: "", findings: [] as (typeof state.v2.runs)[number]["findings"] };
      state.v2.runs.unshift(run);
      setTimeout(() => {
        const created = todo({ title: "Answer Sara about the old blog links", gist: "She asked in the chat you haven’t opened since yesterday.", project: "Northwind Studio", priority: 2, cover: "art:chat", source: "job", created_at: iso(), due_at: atTime(addDays(dayKey(new Date(), "Asia/Karachi"), 1), 12, 0, "Asia/Karachi").toISOString() });
        state.todos.unshift(created);
        log(state.v2, { actor: "heartbeat", kind: "todo", action: "add", title: `Added “${created.title}”`, ref: created.id, undo: () => void (state.todos = state.todos.filter((t) => t !== created)) });
        const older = state.v2.runs[1]?.findings.filter((f) => f.state === "new") ?? [];
        Object.assign(run, {
          status: "done",
          finished_at: iso(),
          summary: "Checked 2 new emails, 1 unread chat and 12 notes.",
          findings: [{ id: newId(), source: "chats", title: "Sara is waiting for your answer", detail: "I added a to-do for tomorrow at noon.", url: "", todo_id: created.id, state: "new" }, ...older],
        });
      }, mockTiming.chatChunk * 60);
      return json(run, 201);
    }
    if (method === "PATCH" && a === "findings") {
      const found = state.v2.runs.flatMap((r) => r.findings).find((f) => f.id === b);
      if (!found) return fail(404, "Not found");
      Object.assign(found, pick<typeof found>(await readBody(request), ["state"]));
      return json(found);
    }
  }

  if (root === "mail" && a === "accounts") {
    if (method === "GET") return json(state.v2.mail);
    if (method === "POST") {
      const body = await readBody(request);
      const email = String(body.email ?? "");
      if (!/^\S+@\S+\.\S+$/.test(email)) return fail(400, "That is not an email address");
      await wait(mockTiming.chatChunk * 15);
      if (body.password === "wrong") return fail(400, "The mail server refused this password");
      const account = { id: newId(), label: String(body.label ?? ""), email, host: `mail.${email.split("@")[1]}`, port: 993, username: email, status: "ok" as const, error: "", last_checked: iso() };
      state.v2.mail.push(account);
      return json(account, 201);
    }
    if (method === "DELETE" && b) {
      state.v2.mail = state.v2.mail.filter((m) => m.id !== b);
      return json({ ok: true });
    }
  }

  if (root === "files") {
    if (method === "POST" && !a) {
      const body = await readBody(request);
      if (!/^image\/(png|jpeg|webp|gif)$/.test(String(body.mime))) return fail(400, "Only png, jpeg, webp and gif pictures");
      const fileId = newId();
      state.v2.files.set(fileId, { mime: String(body.mime), data: String(body.data ?? "") });
      return json({ url: `/files/${fileId}` }, 201);
    }
    const file = a ? state.v2.files.get(a) : undefined;
    if (method !== "GET" || !file) return fail(404, "File not found");
    return new Response(Buffer.from(file.data, "base64"), { headers: { "content-type": file.mime, "x-content-type-options": "nosniff" } });
  }

  if (root === "providers") {
    if (method === "GET" && !a) return json(state.providers);
    const provider = state.providers.providers.find((p) => p.id === a);
    if (!provider || !a) return fail(404, "Provider not found");
    if (method === "POST" && b === "oauth") {
      const body = await readBody(request);
      const chosen = state.providers.auth_methods[a]?.[Number(body.method)];
      if (chosen?.type !== "oauth") return fail(400, "Not a sign-in method");
      const needsCode = a !== "openai";
      if (c === "start") {
        return json({
          url: `https://example.com/mock-oauth/${a}`,
          method: needsCode ? "code" : "auto",
          instructions: needsCode
            ? "Sign in, then paste the code here. (Mock: any text works.)"
            : "Sign in and enter the code MOCK-1234. (Mock: it connects by itself.)",
        });
      }
      if (c === "finish") {
        if (needsCode && !body.code) return fail(400, "code is required");
        if (!needsCode) await wait(mockTiming.oauth);
        provider.connected = true;
        return json({ ok: true });
      }
    }
    if (method === "PUT" && b === "key") {
      const body = await readBody(request);
      if (typeof body.key !== "string" || !body.key.trim()) return fail(400, "key is required");
      provider.connected = true;
      return json({ ok: true });
    }
    if (method === "DELETE" && b === "auth") {
      provider.connected = false;
      return json({ ok: true });
    }
  }

  if (root === "chat") {
    if (method === "GET" && a === "events") return eventStream(request.signal);
    if (a !== "sessions") return fail(404, "Not found");
    if (!b) {
      if (method === "GET") return json([...state.sessions].sort((x, y) => y.updated.localeCompare(x.updated)));
      if (method === "POST") {
        const body = await readBody(request);
        if (!["hq", "brain", "library"].includes(String(body.agent))) return fail(400, "agent is required");
        const session: ChatSession = {
          id: newId(),
          agent: body.agent as AgentName,
          title: typeof body.title === "string" && body.title ? body.title : "New chat",
          updated: iso(),
        };
        state.sessions.unshift(session);
        state.messages[session.id] = [];
        return json({ id: session.id }, 201);
      }
    }
    const session = state.sessions.find((s) => s.id === b);
    if (!session) return fail(404, "Chat not found");
    if (method === "DELETE" && !c) {
      state.sessions = state.sessions.filter((s) => s.id !== b);
      delete state.messages[session.id];
      return json({ ok: true });
    }
    if (c === "messages") {
      if (method === "GET") return json(state.messages[session.id] ?? []);
      if (method === "POST") {
        const body = await readBody(request);
        const text = typeof body.text === "string" ? body.text.trim() : "";
        if (!text) return fail(400, "text is required");
        (state.messages[session.id] ??= []).push({ id: newId(), role: "user", text, parts: [] });
        if (session.title === "New chat") session.title = text.slice(0, 60);
        session.updated = iso();
        void reply(session, text, body.context as ChatContext | undefined);
        return json({ ok: true }, 202);
      }
    }
  }

  return fail(404, "Not found");
}

/** Copies the listed fields that are present. The mock trusts their types. */
function pick<T>(body: Body, keys: readonly (keyof T & string)[]): Partial<T> {
  return Object.fromEntries(keys.filter((k) => k in body).map((k) => [k, body[k]])) as Partial<T>;
}
