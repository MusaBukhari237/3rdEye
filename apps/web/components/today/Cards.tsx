"use client";

import type { Todo } from "@thirdeye/contract";
import Link from "next/link";
import { type CSSProperties, type FormEvent, type ReactNode, useMemo, useState } from "react";
import { thumbOf } from "@/lib/cover";
import { useTodoActions } from "@/lib/hooks";
import { type DayProgress, type Routine, weekDone } from "@/lib/stats";
import { addDays, atTime, dayKey, END_OF_DAY, formatTime, wallTime } from "@/lib/time";
import { BackIcon, ChevronIcon, FlameIcon, PlusIcon } from "../icons";
import { Menu, MenuItem } from "../Menu";
import { Thumb, tintOf, tintStyle } from "../Thumb";
import { Tick } from "../todos/TodoPic";

export function Panel({ title, aside, className = "", index = 0, children }: { title: ReactNode; aside?: ReactNode; className?: string; index?: number; children: ReactNode }) {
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

/** How far today is, as a ring that closes while you tick things off. */
export function DayCard({ progress }: { progress: DayProgress }) {
  const parts = [
    { id: "done", label: "Done", value: progress.done, color: "var(--lime)" },
    { id: "doing", label: "Doing", value: progress.doing, color: "var(--cyan)" },
    { id: "left", label: "Left", value: progress.left, color: "var(--amber)" },
  ];
  const total = Math.max(1, progress.total);
  // Round ends need room between the parts.
  const gap = parts.filter((part) => part.value).length > 1 ? 4.5 : 0;
  let at = 0;
  return (
    <section aria-label="Today" className="card rise flex min-h-0 items-center gap-5 p-5" style={{ "--i": 1 } as CSSProperties}>
      <div className="relative aspect-square h-full max-h-40 min-h-24 shrink-0">
        <svg viewBox="0 0 100 100" className="size-full -rotate-90" fill="none" strokeWidth="11" strokeLinecap="round" aria-hidden="true">
          <circle cx="50" cy="50" r="43" stroke="var(--surface-2)" />
          {parts.map((part) => {
            const share = (part.value / total) * 100;
            const from = at;
            at += share;
            return (
              part.value > 0 && (
                <circle
                  key={part.id}
                  cx="50"
                  cy="50"
                  r="43"
                  pathLength={100}
                  stroke={part.color}
                  strokeDasharray={`${Math.max(0.01, share - gap)} 100`}
                  strokeDashoffset={-(from + gap / 2)}
                  className="transition-[stroke-dasharray,stroke-dashoffset] duration-700 ease-[var(--ease)]"
                />
              )
            );
          })}
        </svg>
        <p className="num absolute inset-0 grid place-items-center text-3xl font-medium">{progress.percent}%</p>
      </div>
      <ul className="min-w-0 flex-1 space-y-0.5">
        {parts.map((part) => (
          <li key={part.id}>
            <Link href={part.id === "done" ? "/todos?view=list&show=done" : "/todos?view=board&group=status"} className="-mx-2 flex min-h-10 items-center gap-3 rounded-xl px-2 hover:bg-surface-2">
              <span className="size-3 shrink-0 rounded-full" style={{ background: part.color }} />
              <span className="flex-1 truncate text-muted">{part.label}</span>
              <span className="num text-xl font-medium">{part.value}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Things that come back: tick them, see the streak, add one right here. */
export function Routines({ list, later, timezone, now, onOpen }: { list: Routine[]; later: number; timezone: string; now: Date; onOpen: (id: string) => void }) {
  const { add, toggle } = useTodoActions();
  const [text, setText] = useState("");
  const open = list.filter((item) => !item.doneToday);
  const sorted = [...open, ...list.filter((item) => item.doneToday)];

  function save(event: FormEvent) {
    event.preventDefault();
    const title = text.trim();
    if (!title) return;
    setText("");
    void add({ title, repeat: "daily", due_at: atTime(dayKey(now, timezone), END_OF_DAY.hour, END_OF_DAY.minute, timezone).toISOString() });
  }

  return (
    <Panel
      index={3}
      title="Every day"
      aside={<span className="text-sm text-muted">{list.length === 0 ? "" : open.length ? `${list.length - open.length} of ${list.length}` : "All done"}</span>}
    >
      <ul className="-mx-2 min-h-0 flex-1 space-y-0.5 overflow-y-auto">
        {sorted.map(({ todo, doneToday, week, streak }) => (
          <li key={todo.series_id ?? todo.id} className="routine" data-done={doneToday ? "" : undefined}>
            <button type="button" onClick={() => onOpen(todo.id)} className="flex min-w-0 flex-1 items-center gap-3 py-1.5 pl-2 text-left">
              <span className="relative isolate size-11 shrink-0 overflow-hidden rounded-[0.875rem]">
                <Thumb thumb={thumbOf(todo)} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate leading-tight">{todo.title}</span>
                <span className="mt-1.5 flex items-center gap-2" role="img" aria-label={`Done ${week.filter(Boolean).length} of the last 7 days`}>
                  <span className="flex gap-1">
                    {week.map((done, i) => (
                      <span key={i} className={`h-1.5 rounded-full transition-all duration-500 ${i === week.length - 1 ? "w-4" : "w-2"} ${done ? "bg-lime" : "bg-surface-2"}`} />
                    ))}
                  </span>
                  {streak > 1 && (
                    <span className="inline-flex items-center gap-0.5 text-xs text-muted">
                      <FlameIcon width={13} height={13} className="text-amber" fill="currentColor" /> {streak}
                    </span>
                  )}
                </span>
              </span>
            </button>
            <Tick todo={todo} onToggle={toggle} />
          </li>
        ))}
        {list.length === 0 && <li className="px-2 py-3 text-muted">{later ? `Nothing to repeat today, ${later} coming up.` : "Things you do again and again live here."}</li>}
      </ul>
      <form onSubmit={save} className="mt-2 flex shrink-0 items-center gap-2 rounded-full bg-surface-2 pl-4 focus-within:ring-2 focus-within:ring-accent">
        <input className="min-h-11 min-w-0 flex-1 bg-transparent outline-none" placeholder="Add something for every day" aria-label="Add something for every day" value={text} onChange={(event) => setText(event.target.value)} />
        <button type="submit" className="icon-btn" aria-label="Add" disabled={!text.trim()} style={{ opacity: text.trim() ? 1 : 0.4 }}>
          <PlusIcon width={19} height={19} />
        </button>
      </form>
    </Panel>
  );
}

/** Everything with a time today, in order, with a line where "now" is. */
export function DayStrip({ todos, timezone, now, onOpen }: { todos: Todo[]; timezone: string; now: Date; onOpen: (id: string) => void }) {
  const { update, toggle } = useTodoActions();
  const today = dayKey(now, timezone);
  const items = todos
    .filter((t) => t.status === "open")
    .flatMap((t) => {
      const at = [t.remind_at, t.due_at].find((v) => v && dayKey(new Date(v), timezone) === today);
      if (!at) return [];
      const w = wallTime(new Date(at), timezone);
      return [{ todo: t, at: new Date(at), anytime: w.hour === END_OF_DAY.hour && w.minute === END_OF_DAY.minute }];
    })
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  const firstLater = items.findIndex((i) => i.at > now);
  const hour = wallTime(now, timezone).hour;
  const times: [label: string, days: number, hour: number][] = [
    ...([["At noon", 12], ["At 5 PM", 17], ["Tonight, 9 PM", 21]] as const).filter(([, h]) => h > hour).map(([label, h]) => [label, 0, h] as [string, number, number]),
    ["Tomorrow morning", 1, 9],
  ];

  return (
    <Panel
      index={4}
      className="today-strip"
      title="The rest of today"
      aside={
        <Link href="/todos?view=board&group=date" className="btn btn-quiet min-h-9 px-3">
          Whole week <ChevronIcon width={16} height={16} />
        </Link>
      }
    >
      <ul className="no-bar fade-x -mx-5 flex min-h-0 flex-1 snap-x scroll-px-5 gap-3 overflow-x-auto px-5 pb-1">
        {items.map(({ todo, at, anytime }, i) => {
          const thumb = thumbOf(todo);
          return (
            <li key={todo.id} className="flex shrink-0 snap-start items-stretch gap-3">
              {i === firstLater && (
                <span aria-hidden="true" className="ml-1 flex flex-col items-center gap-1.5 text-xs font-medium text-accent">
                  Now
                  <span className="w-0.5 flex-1 rounded-full bg-accent" />
                </span>
              )}
              <div className="group flex w-56 flex-col">
                <Menu
                  label={`Change the time of ${todo.title}`}
                  align="start"
                  width="w-52"
                  triggerClass="num mb-1 -ml-2 min-h-7 rounded-lg px-2 text-left text-sm text-muted hover:bg-surface-2 hover:text-fg"
                  trigger={anytime ? "Any time" : formatTime(at, timezone)}
                >
                  {(close) =>
                    times.map(([label, days, h]) => (
                      <MenuItem
                        key={label}
                        onClick={() => {
                          close();
                          void update(todo.id, { due_at: atTime(addDays(today, days), h, 0, timezone).toISOString() });
                        }}
                      >
                        {label}
                      </MenuItem>
                    ))
                  }
                </Menu>
                <div className="pic pic-lift flex min-h-20 flex-1 flex-col justify-end rounded-3xl" style={tintStyle(tintOf(thumb))}>
                  <Thumb thumb={thumb} clear="bottom" />
                  <button type="button" className="absolute inset-0 rounded-3xl" aria-label={`Open “${todo.title}”`} onClick={() => onOpen(todo.id)} />
                  <Tick todo={todo} onToggle={toggle} onPicture className="absolute! top-1 right-1" />
                  <p className="pointer-events-none relative line-clamp-2 p-3.5 leading-snug font-medium">{todo.title}</p>
                </div>
              </div>
            </li>
          );
        })}
        {items.length === 0 && <li className="grid min-h-28 flex-1 place-items-center text-muted">Nothing else has a time today.</li>}
      </ul>
    </Panel>
  );
}

/** What got done, day by day. Pick a day to see the things themselves; go back through earlier weeks. */
export function Week({ todos, timezone, now, onOpen }: { todos: Todo[]; timezone: string; now: Date; onOpen: (id: string) => void }) {
  const [back, setBack] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const days = useMemo(() => weekDone(todos, new Date(now.getTime() - back * 7 * 86_400_000), timezone), [todos, now, back, timezone]);
  const max = Math.max(4, ...days.map((day) => day.done));
  const total = days.reduce((sum, day) => sum + day.done, 0);
  const current = days.find((day) => day.key === picked) ?? days.findLast((day) => day.done > 0) ?? days.at(-1)!;
  const done = todos.filter((todo) => todo.status === "done" && todo.done_at && dayKey(new Date(todo.done_at), timezone) === current.key);
  const today = dayKey(now, timezone);
  const nameOf = (key: string) =>
    key === today ? "Today" : new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(new Date(`${key}T00:00:00Z`));

  return (
    <Panel
      index={5}
      className="today-week"
      title={back === 0 ? "This week" : back === 1 ? "The week before" : `${back} weeks ago`}
      aside={
        <span className="flex items-center text-sm text-muted">
          <span className="num mr-1 font-medium text-fg">{total}</span> done
          <button type="button" className="icon-btn -my-2 ml-1 size-9" aria-label="Earlier" title="Earlier" onClick={() => (setBack(back + 1), setPicked(null))}>
            <BackIcon width={17} height={17} />
          </button>
          <button type="button" className="icon-btn -my-2 -mr-2 size-9" aria-label="Later" title="Later" disabled={back === 0} style={{ opacity: back ? 1 : 0.3 }} onClick={() => (setBack(back - 1), setPicked(null))}>
            <ChevronIcon width={17} height={17} />
          </button>
        </span>
      }
    >
      <div className="flex min-h-0 flex-1 gap-4">
        <ul className="flex min-h-28 min-w-0 flex-[1.15] items-stretch gap-1.5">
          {days.map((day) => {
            const on = day.key === current.key;
            return (
              <li key={day.key} className="min-w-0 flex-1">
                <button type="button" aria-pressed={on} aria-label={`${nameOf(day.key)}: ${day.done} done`} onClick={() => setPicked(day.key)} className="week-day">
                  <span className="week-bar">
                    <span className="week-fill num" data-empty={day.done ? undefined : ""} style={{ height: `${Math.max(16, (day.done / max) * 100)}%` }}>
                      {day.done || ""}
                    </span>
                  </span>
                  <span className="text-xs">{day.label.slice(0, 2)}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <div key={current.key} className="flex min-w-0 flex-1 animate-[fade_0.3s] flex-col">
          <p className="mb-1.5 text-sm text-muted">{nameOf(current.key)}</p>
          <ul className="-mx-1.5 min-h-0 flex-1 overflow-y-auto">
            {done.map((todo) => (
              <li key={todo.id}>
                <button type="button" onClick={() => onOpen(todo.id)} className="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-1.5 text-left hover:bg-surface-2">
                  <span className="relative isolate size-8 shrink-0 overflow-hidden rounded-[0.625rem]">
                    <Thumb thumb={thumbOf(todo)} />
                  </span>
                  <span className="truncate text-sm">{todo.title}</span>
                </button>
              </li>
            ))}
            {done.length === 0 && <li className="px-1.5 py-2 text-sm text-muted">{current.key === today ? "Nothing yet. The day is young." : "A quiet day."}</li>}
          </ul>
        </div>
      </div>
    </Panel>
  );
}
