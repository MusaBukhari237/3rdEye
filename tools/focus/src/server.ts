import { randomUUID } from "node:crypto";
import { defineTool, type ToolContext } from "@thirdeye/tool-sdk";
import type { Methods, Run, State } from "./types.ts";

type Recent = State["recent"][number];
type Saved = { run: Run | null; recent: Recent[]; last_minutes: number };
type ContextMethods = { [K in keyof Methods]: (ctx: ToolContext, ...args: Parameters<Methods[K]>) => Promise<ReturnType<Methods[K]>> };

const KEY = "sessions";
const MINUTE = 60_000;
const DAY = 86_400_000;
const empty = (): Saved => ({ run: null, recent: [], last_minutes: 0 });
const read = async (ctx: ToolContext) => await ctx.storage.get<Saved>(KEY) ?? empty();

export function elapsed(run: Run, now: number) {
  return Math.max(0, (run.paused_at ? Date.parse(run.paused_at) : now) - Date.parse(run.started) - run.paused_ms);
}

export function localDay(time: number, zone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(time);
}

export function summarize(saved: Saved, zone: string, now: number, usual: number): State {
  const day = localDay(now, zone);
  const noon = Date.parse(day + "T12:00:00Z");
  const days = new Map<string, number>();
  for (const entry of saved.recent) {
    const key = localDay(Date.parse(entry.at), zone);
    days.set(key, (days.get(key) ?? 0) + entry.minutes);
  }
  const date = (offset: number) => new Date(noon + offset * DAY).toISOString().slice(0, 10);
  let streak = 0;
  const first = days.get(day) ? 0 : -1;
  for (let d = first; (days.get(date(d)) ?? 0) > 0; d--) streak++;
  return { run: saved.run, today: days.get(day) ?? 0,
    week: Array.from({ length: 7 }, (_, i) => ({ day: date(i - 6), minutes: days.get(date(i - 6)) ?? 0 })),
    streak, recent: saved.recent.slice(0, 35), last_minutes: saved.last_minutes || usual };
}

async function show(ctx: ToolContext, saved: Saved) {
  const [{ timezone }, settings] = await Promise.all([ctx.environment(), ctx.settings.get()]);
  return summarize(saved, timezone, Date.now(), Number(settings.minutes ?? 25));
}

async function quiet(ctx: ToolContext, saved: Saved) {
  const run = saved.run;
  const hold = run && !run.paused_at && (await ctx.settings.get()).quiet !== false
    ? Math.max(0, run.minutes * MINUTE - elapsed(run, Date.now())) : 0;
  await ctx.holdNotices(hold).catch(() => {});
}

async function publish(ctx: ToolContext, saved: Saved) {
  await ctx.storage.set(KEY, JSON.parse(JSON.stringify(saved)));
  await quiet(ctx, saved);
  const state = await show(ctx, saved);
  ctx.emit("state", state);
  await ctx.status(saved.run ? (saved.run.paused_at ? "Paused" : "Focusing") : "");
  return state;
}

let tail: Promise<unknown> = Promise.resolve();
function serial<T>(work: () => Promise<T>) {
  const pending = tail.then(work);
  tail = pending.catch(() => {});
  return pending;
}

async function finish(ctx: ToolContext, saved: Saved, finished: boolean, note: string, now: number) {
  const run = saved.run;
  if (!run) return show(ctx, saved);
  const actual = Math.min(run.minutes, Math.round(elapsed(run, now) / MINUTE));
  const entry: Recent = { id: run.id, title: run.title, minutes: actual, at: new Date(now).toISOString(), finished, note };
  const state = await publish(ctx, { run: null, recent: [entry, ...saved.recent].slice(0, 120), last_minutes: run.minutes });
  if (run.todo_id && actual > 0) {
    try {
      const todo = (await ctx.todos.list({ q: run.title })).find(({ id }) => id === run.todo_id);
      if (todo) await ctx.todos.update(todo.id, { description: [todo.description,
        `Focused for ${actual} ${actual === 1 ? "minute" : "minutes"}.${note ? " " + note : ""}`].filter(Boolean).join("\n\n") });
    } catch { ctx.log("Could not also write the focus time on the to-do."); }
  }
  return state;
}

const methods: ContextMethods = {
  state: (ctx) => serial(async () => show(ctx, await read(ctx))),
  start: (ctx, input) => serial(async () => {
    if (!input || !Number.isInteger(input.minutes) || input.minutes < 1 || input.minutes > 180) throw new Error("Choose between 1 and 180 minutes.");
    const saved = await read(ctx);
    if (saved.run) return show(ctx, saved);
    const todo_id = typeof input.todo_id === "string" ? input.todo_id : "";
    const todo = todo_id ? (await ctx.todos.list({ q: typeof input.title === "string" ? input.title.slice(0, 500) : undefined })).find(({ id }) => id === todo_id) : undefined;
    if (todo_id && !todo) throw new Error("That to-do could not be found. Pick another one.");
    const title = (todo?.title ?? (typeof input.title === "string" ? input.title.trim() : "")).slice(0, 120) || "Focus time";
    return publish(ctx, { ...saved, last_minutes: input.minutes, run: { id: randomUUID(), title, todo_id,
      minutes: input.minutes, started: new Date().toISOString(), paused_at: "", paused_ms: 0 } });
  }),
  pause: (ctx) => serial(async () => {
    const saved = await read(ctx);
    if (!saved.run || saved.run.paused_at) return show(ctx, saved);
    return publish(ctx, { ...saved, run: { ...saved.run, paused_at: new Date().toISOString() } });
  }),
  resume: (ctx) => serial(async () => {
    const saved = await read(ctx);
    if (!saved.run?.paused_at) return show(ctx, saved);
    const paused_ms = saved.run.paused_ms + Math.max(0, Date.now() - Date.parse(saved.run.paused_at));
    return publish(ctx, { ...saved, run: { ...saved.run, paused_at: "", paused_ms } });
  }),
  stop: (ctx, input) => serial(async () => {
    if (typeof input?.finished !== "boolean") throw new Error("Say whether you finished.");
    return finish(ctx, await read(ctx), input.finished, typeof input.note === "string" ? input.note.trim().slice(0, 280) : "", Date.now());
  }),
};

export default defineTool({
  methods,
  async start(ctx) {
    await quiet(ctx, await read(ctx));
    ctx.every(1000, () => serial(async () => {
      const saved = await read(ctx);
      const now = Date.now();
      if (!saved.run || saved.run.paused_at || elapsed(saved.run, now) < saved.run.minutes * MINUTE) return;
      await finish(ctx, saved, true, "", now);
      await ctx.notify({ title: "Focus time is up", body: saved.run.title, href: "/tool/focus" });
    }));
  },
  settingsChanged: (ctx) => serial(async () => quiet(ctx, await read(ctx))),
  async heartbeat(ctx) {
    const state = await methods.state(ctx);
    return { summary: state.today ? `You focused for ${state.today} minutes today.` : "No focus time recorded today." };
  },
  async command(ctx, id) {
    if (id === "start") await methods.start(ctx, { minutes: Number((await ctx.settings.get()).minutes ?? 25) });
  },
  skills: {
    status: { about: "See whether the focus timer is running and how much time was recorded today.", input: {}, writes: false,
      run: methods.state },
    start: { about: "Start the focus timer for a number of minutes, with an optional title.", writes: true,
      input: { type: "object", properties: { minutes: { type: "integer", minimum: 1, maximum: 180 }, title: { type: "string", maxLength: 120 } }, required: ["minutes"] },
      run: (ctx, input) => methods.start(ctx, { minutes: Number(input.minutes), title: typeof input.title === "string" ? input.title : undefined }) },
  },
});
