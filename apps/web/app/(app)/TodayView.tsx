"use client";

import type { Heartbeat, HeartbeatFinding, HeartbeatSource, Todo } from "@thirdeye/contract";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type CSSProperties, type ReactNode, useMemo, useState } from "react";
import useSWR from "swr";
import { askAgent } from "@/components/agent/Dock";
import { PillBars, SplitBar, WeekDots } from "@/components/charts";
import {
  BrainIcon,
  ChatIcon,
  CheckIcon,
  ChevronIcon,
  CloseIcon,
  FlameIcon,
  MailIcon,
  PulseIcon,
  TodoIcon,
} from "@/components/icons";
import { Menu, MenuItem } from "@/components/Menu";
import { useToast } from "@/components/Toast";
import { SelectedTodo } from "@/components/todos/SelectedTodo";
import { CoverImage, Steps, Tick, When } from "@/components/todos/TodoPic";
import { Loading, LoadError, Page, Spinner } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { coverOf, gistOf } from "@/lib/cover";
import { KEYS, useNow, useSettings, useTodoActions, useTodos, useUrlSelection } from "@/lib/hooks";
import { byProject, byUrgency, dayProgress, routines, weekDone } from "@/lib/stats";
import { addDays, atTime, dayKey, END_OF_DAY, formatTime, formatWhen, wallTime } from "@/lib/time";

const greeting = (hour: number) => (hour < 5 ? "Still up" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening");

function Panel({
  title,
  aside,
  className = "",
  index = 0,
  children,
}: {
  title: ReactNode;
  aside?: ReactNode;
  className?: string;
  index?: number;
  children: ReactNode;
}) {
  return (
    <section className={`card rise flex min-h-0 min-w-0 flex-col p-5 ${className}`} style={{ "--i": index } as CSSProperties}>
      <header className="mb-3 flex min-h-8 shrink-0 items-center justify-between gap-3">
        <h2 className="truncate text-lg font-medium">{title}</h2>
        {aside}
      </header>
      {children}
    </section>
  );
}

/** The one thing to look at now, as large as it deserves, with the next ones one tap away. */
function Focus({ queue, timezone, now, onOpen }: { queue: Todo[]; timezone: string; now: Date; onOpen: (id: string) => void }) {
  const { update, toggle } = useTodoActions();
  const [picked, setPicked] = useState<string | null>(null);
  const todo = queue.find((t) => t.id === picked) ?? queue[0];
  const shell = "rise @3xl:col-span-2 @6xl:col-span-5 @6xl:row-span-2 min-h-[27rem]";

  if (!todo) {
    return (
      <section className={`card flex flex-col items-center justify-center gap-3 p-8 text-center ${shell}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/art/routine.webp" alt="" className="size-32 rounded-[2rem]" />
        <h2 className="text-3xl font-medium">Nothing is waiting</h2>
        <button type="button" className="btn btn-primary" onClick={() => askAgent("Add a to-do: ")}>
          Add a to-do
        </button>
      </section>
    );
  }

  const cover = coverOf(todo);
  const snooze = (days: number, hour: number, minute: number) => {
    setPicked(null);
    void update(todo.id, { due_at: atTime(addDays(dayKey(now, timezone), days), hour, minute, timezone).toISOString() });
  };
  const next = queue.slice(0, 5);

  return (
    <section aria-label="Now" className={`pic focus-card flex flex-col justify-end rounded-[2.25rem] ${shell}`} style={{ "--a": cover.tint } as CSSProperties}>
      <CoverImage key={todo.id} todo={todo} hero />
      <div className="p-5 @md:p-7">
        <p className="mb-2 flex flex-wrap items-center gap-2.5 text-sm text-white/90">
          <When todo={todo} timezone={timezone} now={now} onPicture />
          {todo.project && <span>{todo.project}</span>}
          <Steps todo={todo} />
        </p>
        <h2 className="line-clamp-3 text-3xl leading-[1.08] font-medium tracking-tight text-balance @2xl:text-[2.6rem]">
          <button type="button" className="text-left hover:underline hover:decoration-2 hover:underline-offset-4" onClick={() => onOpen(todo.id)}>
            {todo.title}
          </button>
        </h2>
        {gistOf(todo) && <p className="mt-2.5 line-clamp-2 max-w-xl text-lg leading-snug text-white/90">{gistOf(todo)}</p>}

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="inline-flex min-h-12 items-center gap-2 rounded-full bg-white px-6 font-medium text-[#0a0e1e] transition-transform active:scale-95"
            onClick={() => {
              setPicked(null);
              void toggle(todo);
            }}
          >
            <CheckIcon width={19} height={19} strokeWidth={2.4} /> Done
          </button>
          <button
            type="button"
            className="pic-btn min-h-12"
            aria-pressed={todo.stage === "doing"}
            onClick={() => void update(todo.id, { stage: todo.stage === "doing" ? "todo" : "doing" })}
          >
            {todo.stage === "doing" ? "Working on it" : "Start"}
          </button>
          <Menu label="Move to later" side="top" align="start" width="w-48" triggerClass="pic-btn min-h-12" trigger="Later">
            {(close) => (
              <>
                {wallTime(now, timezone).hour < 20 && (
                  <MenuItem
                    onClick={() => {
                      close();
                      snooze(0, 21, 0);
                    }}
                  >
                    Tonight, 9 PM
                  </MenuItem>
                )}
                <MenuItem
                  onClick={() => {
                    close();
                    snooze(1, END_OF_DAY.hour, END_OF_DAY.minute);
                  }}
                >
                  Tomorrow
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    close();
                    snooze(7, END_OF_DAY.hour, END_OF_DAY.minute);
                  }}
                >
                  In a week
                </MenuItem>
              </>
            )}
          </Menu>
        </div>

        {next.length > 1 && (
          <ul aria-label="Up next" className="mt-5 flex gap-2">
            {next.map((item) => {
              const on = item.id === todo.id;
              return (
                <li key={item.id} className={`min-w-0 transition-[flex-grow] duration-500 ease-[var(--ease)] ${on ? "grow-[2.2]" : "grow"} basis-0`}>
                  <button
                    type="button"
                    aria-pressed={on}
                    aria-label={`Show “${item.title}”`}
                    title={item.title}
                    onClick={() => setPicked(item.id)}
                    style={{ "--a": coverOf(item).tint } as CSSProperties}
                    className={`strip block h-14 w-full rounded-2xl border-2 ${on ? "border-white" : "border-white/25 opacity-80 hover:opacity-100"}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={coverOf(item).src} alt="" data-photo={coverOf(item).art ? undefined : ""} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

const SOURCE: Record<HeartbeatSource, { label: string; icon: ReactNode; color: string }> = {
  email: { label: "Email", icon: <MailIcon width={19} height={19} />, color: "bg-[#1f5bff] text-white" },
  chats: { label: "Unread chat", icon: <ChatIcon width={19} height={19} />, color: "bg-[#6a4df5] text-white" },
  memory: { label: "Memory", icon: <BrainIcon width={19} height={19} />, color: "bg-lime text-black" },
  todos: { label: "To-dos", icon: <TodoIcon width={19} height={19} />, color: "bg-amber text-black" },
};

function HeartbeatPanel({ onOpen }: { onOpen: (id: string) => void }) {
  const { data, error, mutate } = useSWR<Heartbeat>(KEYS.heartbeat, {
    refreshInterval: (latest) => (latest?.runs[0]?.status === "running" ? 2_000 : 60_000),
  });
  const todos = useTodos();
  const { timezone } = useSettings();
  const toast = useToast();
  const now = useNow();
  const [starting, setStarting] = useState(false);
  const last = data?.runs[0];
  const running = last?.status === "running";
  // While a new check runs, the previous findings stay readable.
  const shown = running ? data?.runs[1] : last;
  const findings = shown?.findings.filter((f) => f.state === "new") ?? [];

  async function run() {
    setStarting(true);
    try {
      await api("/heartbeat/run", { method: "POST" });
      await mutate();
    } catch (cause) {
      toast({ message: `Couldn't start the check. ${errorMessage(cause)}`, tone: "error" });
    } finally {
      setStarting(false);
    }
  }

  async function dismiss(finding: HeartbeatFinding) {
    try {
      await api(`/heartbeat/findings/${encodeURIComponent(finding.id)}`, { method: "PATCH", body: { state: "dismissed" } });
      await mutate();
    } catch (cause) {
      toast({ message: `Not cleared. ${errorMessage(cause)}`, tone: "error" });
    }
  }

  return (
    <Panel
      index={2}
      className="@3xl:col-span-2 @6xl:col-span-4 @6xl:row-span-2"
      title={
        <span className="flex items-center gap-2.5">
          <PulseIcon width={21} height={21} className="text-accent" /> Found for you
        </span>
      }
      aside={
        <button type="button" className="btn min-h-10 px-4" disabled={running || starting} onClick={run}>
          {running || starting ? <Spinner /> : null}
          {running ? "Checking" : "Check now"}
        </button>
      }
    >
      {error && <LoadError message={errorMessage(error)} onRetry={() => void mutate()} />}
      {last?.status === "failed" && <p className="mb-3 rounded-2xl bg-danger-soft px-4 py-3 text-sm text-danger">The last check failed. {last.error}</p>}
      <ul className="fade-end -mx-1 min-h-0 flex-1 space-y-2 overflow-y-auto px-1">
        {findings.map((finding) => {
          const source = SOURCE[finding.source];
          const todo = finding.todo_id ? todos.data?.find((t) => t.id === finding.todo_id) : undefined;
          return (
            <li key={finding.id} className="tile flex gap-3 p-3">
              <span title={source.label} className={`grid size-10 shrink-0 place-items-center rounded-2xl ${source.color}`}>
                {source.icon}
                <span className="sr-only">{source.label}</span>
              </span>
              <div className="min-w-0 flex-1">
                <p className="leading-snug font-medium">{finding.title}</p>
                <p className="mt-0.5 text-sm leading-snug text-muted">{finding.detail}</p>
                <div className="mt-1 -ml-3 flex flex-wrap">
                  {todo ? (
                    <button type="button" className="btn btn-quiet px-3 text-accent!" onClick={() => onOpen(todo.id)}>
                      Open to-do
                    </button>
                  ) : (
                    <button type="button" className="btn btn-quiet px-3 text-accent!" onClick={() => askAgent(`Add a to-do: ${finding.title}`)}>
                      Make a to-do
                    </button>
                  )}
                  {finding.url && (
                    <a href={finding.url} target="_blank" rel="noopener noreferrer" className="btn btn-quiet px-3 text-accent!">
                      Open source
                    </a>
                  )}
                </div>
              </div>
              <button type="button" className="icon-btn -mt-1 -mr-1" aria-label={`Clear “${finding.title}”`} onClick={() => void dismiss(finding)}>
                <CloseIcon width={16} height={16} />
              </button>
            </li>
          );
        })}
        {data && findings.length === 0 && last?.status !== "failed" && (
          <li className="grid h-full min-h-32 place-items-center text-center text-muted">{shown ? "All clear. Nothing new to look at." : "No check has run yet."}</li>
        )}
      </ul>
      {shown?.finished_at && (
        <p className="mt-3 shrink-0 text-sm text-muted">
          {shown.summary} {formatWhen(shown.finished_at, timezone, now)}.
        </p>
      )}
    </Panel>
  );
}

/** Everything with a time today, in order, with a line where "now" is. */
function DayStrip({ todos, timezone, now, onOpen, onToggle }: { todos: Todo[]; timezone: string; now: Date; onOpen: (id: string) => void; onToggle: (t: Todo) => void }) {
  const today = dayKey(now, timezone);
  const items = todos
    .filter((t) => t.status === "open")
    .flatMap((t) => {
      const at = [t.remind_at, t.due_at].find((v) => v && dayKey(new Date(v), timezone) === today);
      if (!at) return [];
      const w = wallTime(new Date(at), timezone);
      const anytime = w.hour === END_OF_DAY.hour && w.minute === END_OF_DAY.minute;
      return [{ todo: t, at: new Date(at), anytime }];
    })
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  const firstLater = items.findIndex((i) => i.at > now);

  return (
    <Panel
      index={4}
      className="@3xl:col-span-2 @6xl:col-span-8"
      title="The rest of today"
      aside={
        <Link href="/todos?view=board&group=when" className="btn btn-quiet px-3">
          Whole week <ChevronIcon width={16} height={16} />
        </Link>
      }
    >
      <ul className="no-bar -mx-5 flex flex-1 snap-x gap-3 overflow-x-auto px-5 pb-1">
        {items.map(({ todo, at, anytime }, i) => {
          const cover = coverOf(todo);
          return (
            <li key={todo.id} className="flex shrink-0 snap-start items-stretch gap-3">
              {i === firstLater && (
                <span aria-hidden="true" className="ml-1 flex flex-col items-center gap-1.5 text-xs font-medium text-accent">
                  Now
                  <span className="w-0.5 flex-1 rounded-full bg-accent" />
                </span>
              )}
              <div className="flex w-52 flex-col">
                <span className="num mb-1.5 text-sm text-muted">{anytime ? "Any time" : formatTime(at, timezone)}</span>
                <div className="pic pic-lift flex min-h-40 flex-1 flex-col justify-end rounded-3xl" style={{ "--a": cover.tint } as CSSProperties}>
                  <CoverImage todo={todo} />
                  <button type="button" className="absolute inset-0 rounded-3xl" aria-label={`Open “${todo.title}”`} onClick={() => onOpen(todo.id)} />
                  <Tick todo={todo} onToggle={onToggle} onPicture className="absolute! top-1 right-1" />
                  <p className="pointer-events-none relative line-clamp-2 p-3.5 leading-snug font-medium">{todo.title}</p>
                </div>
              </div>
            </li>
          );
        })}
        {items.length === 0 && <li className="grid min-h-40 flex-1 place-items-center text-muted">Nothing else has a time today.</li>}
      </ul>
    </Panel>
  );
}

export function TodayView() {
  const todos = useTodos();
  const { timezone, data: settings } = useSettings();
  const name = String(settings?.["owner.name"] ?? "").split(" ")[0];
  const { toggle } = useTodoActions();
  const { selected, open, close } = useUrlSelection("id");
  const router = useRouter();
  const now = useNow();
  const list = todos.data;

  const view = useMemo(() => {
    if (!list) return null;
    return {
      queue: byUrgency(list, now, timezone).filter((t) => !t.repeat),
      progress: dayProgress(list, now, timezone),
      week: weekDone(list, now, timezone),
      routines: routines(list, now, timezone),
      laterRoutines: list.filter((t) => t.repeat && t.status === "open").length,
      projects: byProject(list).slice(0, 4),
    };
  }, [list, now, timezone]);

  // The date is only drawn once data has arrived, so the prerendered page never shows a stale one.
  const date = list
    ? new Intl.DateTimeFormat("en-GB", { timeZone: timezone, weekday: "long", day: "numeric", month: "long" }).format(now)
    : null;
  const weekTotal = view?.week.reduce((sum, d) => sum + d.done, 0) ?? 0;

  return (
    <Page title={
        list ? (
          <>
            {greeting(wallTime(now, timezone).hour)}
            {name && <span className="max-sm:hidden">, {name}</span>}
          </>
        ) : (
          "Today"
        )
      } aside={date}>
      {todos.error && <LoadError message={errorMessage(todos.error)} onRetry={() => void todos.mutate()} />}
      {!view && !todos.error && <Loading rows={5} />}

      {view && (
        <div className="@container">
          <div className="grid gap-3 @3xl:grid-cols-2 @3xl:gap-4 @6xl:grid-cols-12 @6xl:grid-rows-[15rem_19rem_auto]">
            <Focus queue={view.queue} timezone={timezone} now={now} onOpen={open} />

            <Panel index={1} title="Today" className="@6xl:col-span-3">
              <div className="flex items-end gap-2.5">
                <span className="num text-6xl leading-none font-medium">{view.progress.percent}%</span>
                <span className="pb-1 text-sm leading-tight text-muted">
                  of today
                  <br />
                  is done
                </span>
              </div>
              <div className="mt-auto">
                <SplitBar
                  label={`${view.progress.done} done, ${view.progress.doing} in progress, ${view.progress.left} left`}
                  parts={[
                    { value: view.progress.done, color: "var(--lime)" },
                    { value: view.progress.doing, color: "var(--cyan)" },
                    { value: view.progress.left, color: "var(--amber)" },
                  ]}
                />
                <dl className="mt-3 grid grid-cols-3 gap-2">
                  {[
                    ["Done", view.progress.done, "bg-lime"],
                    ["Doing", view.progress.doing, "bg-cyan"],
                    ["Left", view.progress.left, "bg-amber"],
                  ].map(([label, value, color]) => (
                    <div key={label} className="flex items-center gap-2">
                      <span className={`h-8 w-1.5 rounded-full ${color}`} />
                      <div>
                        <dd className="num text-xl leading-none font-medium">{value}</dd>
                        <dt className="mt-0.5 text-xs text-muted">{label}</dt>
                      </div>
                    </div>
                  ))}
                </dl>
              </div>
            </Panel>

            <HeartbeatPanel onOpen={open} />

            <Panel index={3} title="Every day" className="@6xl:col-span-3">
              <ul className="-mx-2 min-h-0 flex-1 overflow-y-auto">
                {view.routines.map(({ todo, doneToday, week, streak }) => (
                  <li key={todo.series_id ?? todo.id} className="flex items-center gap-1 rounded-2xl pr-2 hover:bg-surface-2">
                    <Tick todo={todo} onToggle={toggle} />
                    <button type="button" onClick={() => open(todo.id)} className="min-w-0 flex-1 py-2 text-left">
                      <span className={`block truncate ${doneToday ? "text-muted" : ""}`}>{todo.title}</span>
                      <span className="mt-1 flex items-center gap-3">
                        <WeekDots week={week} />
                        {streak > 1 && (
                          <span className="inline-flex items-center gap-1 text-xs text-muted">
                            <FlameIcon width={14} height={14} className="text-amber" /> {streak} days
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {view.routines.length === 0 && (
                <div className="m-auto text-center">
                  <p className="mb-3 text-muted">
                    {view.laterRoutines ? `Nothing to repeat today. ${view.laterRoutines} coming up.` : "Things you do every day live here."}
                  </p>
                  {view.laterRoutines ? (
                    <Link href="/todos?view=list" className="btn">
                      See them
                    </Link>
                  ) : (
                    <button type="button" className="btn" onClick={() => askAgent("Every day, remind me to ")}>
                      Add one
                    </button>
                  )}
                </div>
              )}
            </Panel>

            <DayStrip todos={list!} timezone={timezone} now={now} onOpen={open} onToggle={toggle} />

            <Panel
              index={5}
              title="This week"
              className="@3xl:col-span-2 @6xl:col-span-4"
              aside={
                <span className="text-sm text-muted">
                  <span className="num font-medium text-fg">{weekTotal}</span> done
                </span>
              }
            >
              <PillBars days={view.week} />
            </Panel>

            {view.projects.map((item, i) => {
              const first = view.queue.find((t) => t.project === item.project);
              const total = item.open + item.done;
              return (
                <button
                  key={item.project}
                  type="button"
                  onClick={() => router.push(`/todos?project=${encodeURIComponent(item.project)}`)}
                  className="card rise flex items-center gap-4 p-4 text-left @6xl:col-span-3"
                  style={{ "--i": 6 + i } as CSSProperties}
                >
                  {first && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={coverOf(first).src} alt="" className="size-16 shrink-0 rounded-2xl object-cover" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{item.project}</span>
                    <span className="mb-2 block text-sm text-muted">{item.open} open</span>
                    <SplitBar
                      label={`${item.done} of ${total} done`}
                      parts={[
                        { value: item.done, color: "var(--lime)" },
                        { value: item.open, color: "var(--surface-2)" },
                      ]}
                    />
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <SelectedTodo id={selected} todos={todos.data} validating={todos.isValidating} onClose={close} />
    </Page>
  );
}
