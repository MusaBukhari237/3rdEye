"use client";

import type { Todo } from "@thirdeye/contract";
import { type KeyboardEvent, type PointerEvent, useRef, useState } from "react";
import { gistOf, thumbOf } from "@/lib/cover";
import { useTodoActions } from "@/lib/hooks";
import { addDays, atTime, dayKey, END_OF_DAY, wallTime } from "@/lib/time";
import { askAgent } from "../agent/Composer";
import { CheckIcon, ExternalIcon, PlayIcon, SparkIcon } from "../icons";
import { Menu, MenuItem } from "../Menu";
import { Thumb, tintOf, tintStyle } from "../Thumb";
import { When } from "../todos/TodoPic";

/** How many to-dos are one tap away under the big one. */
const NEXT = 6;
const STEPS = 2;

/** The one thing to look at now, as large as it deserves. Arrow keys go through the next ones. */
export function Focus({ queue, timezone, now, onOpen }: { queue: Todo[]; timezone: string; now: Date; onOpen: (id: string) => void }) {
  const { update, toggle } = useTodoActions();
  const [picked, setPicked] = useState<string | null>(null);
  const card = useRef<HTMLElement>(null);
  const next = queue.slice(0, NEXT);
  const todo = queue.find((t) => t.id === picked) ?? queue[0];

  if (!todo) {
    return (
      <section className="card rise today-focus flex flex-col items-center justify-center gap-4 p-8 text-center">
        <span className="relative isolate size-32 overflow-hidden rounded-[2rem]">
          <Thumb thumb={{ kind: "art", name: "routine" }} />
        </span>
        <h2 className="text-3xl font-medium">Nothing is waiting</h2>
        <button type="button" className="btn btn-primary" onClick={() => askAgent("Add a to-do: ")}>
          Add a to-do
        </button>
      </section>
    );
  }

  const thumb = thumbOf(todo);
  const steps = todo.steps ?? [];
  const firstOpen = Math.max(0, steps.findIndex((step) => !step.done));
  const shownSteps = steps.slice(Math.min(firstOpen, Math.max(0, steps.length - STEPS)), Math.min(firstOpen, Math.max(0, steps.length - STEPS)) + STEPS);
  const doing = todo.stage === "doing";

  const snooze = (days: number, hour: number, minute: number) => {
    setPicked(null);
    void update(todo.id, { due_at: atTime(addDays(dayKey(now, timezone), days), hour, minute, timezone).toISOString() });
  };
  const turn = (by: number) => {
    const at = next.findIndex((t) => t.id === todo.id);
    setPicked(next[(at + by + next.length) % next.length]!.id);
  };
  const keys = (event: KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    turn(event.key === "ArrowRight" ? 1 : -1);
  };
  /** The picture leans towards the pointer. */
  const lean = (event: PointerEvent) => {
    const element = card.current;
    if (!element || event.pointerType !== "mouse") return;
    const box = element.getBoundingClientRect();
    element.style.setProperty("--rx", String((event.clientX - box.left) / box.width - 0.5));
    element.style.setProperty("--ry", String((event.clientY - box.top) / box.height - 0.5));
  };

  return (
    <section
      ref={card}
      aria-label="Now"
      className="pic rise today-focus"
      style={tintStyle(tintOf(thumb))}
      onPointerMove={lean}
      onPointerLeave={() => {
        card.current?.style.setProperty("--rx", "0");
        card.current?.style.setProperty("--ry", "0");
      }}
      onKeyDown={keys}
    >
      <Thumb key={todo.id} thumb={thumb} clear="bottom" className="focus-thumb" />
      <div key={`${todo.id}-words`} className="today-focus-words">
        <p className="mb-2 flex flex-wrap items-center gap-2.5 text-sm text-white/90">
          <When todo={todo} timezone={timezone} now={now} onPicture />
          {todo.project && <span>{todo.project}</span>}
          {todo.origin &&
            (todo.origin.url ? (
              <a href={todo.origin.url} {...(todo.origin.url.startsWith("/") ? {} : { target: "_blank", rel: "noopener noreferrer" })} className="inline-flex items-center gap-1 underline decoration-white/40 underline-offset-3">
                {todo.origin.label} <ExternalIcon width={13} height={13} />
              </a>
            ) : (
              <span>{todo.origin.label}</span>
            ))}
        </p>
        <h2 className="line-clamp-3 text-3xl leading-[1.06] font-medium tracking-tight text-balance @5xl:text-[2.5rem]">
          <button type="button" className="text-left hover:underline hover:decoration-2 hover:underline-offset-4" onClick={() => onOpen(todo.id)}>
            {todo.title}
          </button>
        </h2>
        {gistOf(todo) && <p className="mt-2.5 line-clamp-2 text-lg leading-snug text-white/90">{gistOf(todo)}</p>}

        {shownSteps.length > 0 && (
          <ul className="mt-3 space-y-0.5">
            {shownSteps.map((step) => (
              <li key={step.text}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={step.done}
                  className="today-step"
                  onClick={() => void update(todo.id, { steps: steps.map((s) => (s === step ? { ...s, done: !s.done } : s)) })}
                >
                  <span>{step.done && <CheckIcon width={12} height={12} strokeWidth={3.4} />}</span>
                  <span className={`truncate ${step.done ? "line-through opacity-60" : ""}`}>{step.text}</span>
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-4 flex w-max max-w-[calc(100vw-5rem)] flex-wrap items-center gap-2">
          <button
            type="button"
            className="inline-flex min-h-12 items-center gap-2 rounded-full bg-white px-5 font-medium text-[#0a0e1e] transition-transform hover:scale-[1.03] active:scale-95"
            onClick={() => {
              setPicked(null);
              void toggle(todo);
            }}
          >
            <CheckIcon width={19} height={19} strokeWidth={2.4} /> Done
          </button>
          <button type="button" className="pic-btn min-h-12" aria-pressed={doing} onClick={() => void update(todo.id, { stage: doing ? "todo" : "doing" })}>
            {doing ? <span className="size-2.5 animate-pulse rounded-full bg-lime" /> : <PlayIcon width={15} height={15} />}
            {doing ? "Working on it" : "Start"}
          </button>
          <button type="button" className="pic-btn min-h-12" onClick={() => askAgent(`Help me with “${todo.title}”. `)}>
            <SparkIcon width={17} height={17} /> Help me
          </button>
          <Menu label="Move to later" side="top" align="start" width="w-48" triggerClass="pic-btn min-h-12" trigger="Later">
            {(close) =>
              (
                [
                  ...(wallTime(now, timezone).hour < 20 ? [["Tonight, 9 PM", 0, 21, 0] as const] : []),
                  ["Tomorrow", 1, END_OF_DAY.hour, END_OF_DAY.minute] as const,
                  ["In a week", 7, END_OF_DAY.hour, END_OF_DAY.minute] as const,
                ] as const
              ).map(([label, days, hour, minute]) => (
                <MenuItem
                  key={label}
                  onClick={() => {
                    close();
                    snooze(days, hour, minute);
                  }}
                >
                  {label}
                </MenuItem>
              ))
            }
          </Menu>
        </div>
      </div>

      {next.length > 1 && (
        <p className="today-next-label" aria-hidden>
          <span>Up next</span>
          <span>{next.findIndex((item) => item.id === todo.id) + 1} of {next.length}</span>
        </p>
      )}
      {next.length > 1 && (
        <ul aria-label="Up next" className="today-next">
          {next.map((item) => {
            const on = item.id === todo.id;
            return (
              <li key={item.id} className={`min-w-0 basis-0 transition-[flex-grow] duration-500 ease-[var(--ease)] ${on ? "grow-[1.9]" : "grow"}`}>
                <button type="button" aria-pressed={on} aria-label={`Show “${item.title}”`} title={item.title} onClick={() => setPicked(item.id)} className="today-next-pic">
                  <Thumb thumb={thumbOf(item)} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
