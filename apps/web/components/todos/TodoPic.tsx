"use client";

import type { Todo } from "@thirdeye/contract";
import { isPending } from "@/lib/hooks";
import { formatWhen, isPast } from "@/lib/time";
import { BellIcon, CheckIcon, RepeatIcon } from "../icons";

export function Steps({ todo, className = "" }: { todo: Todo; className?: string }) {
  const steps = todo.steps ?? [];
  if (!steps.length) return null;
  const done = steps.filter((s) => s.done).length;
  return (
    <span className={`inline-flex items-center gap-1.5 ${className}`}>
      <span aria-hidden="true" className="flex gap-0.5">
        {steps.slice(0, 8).map((step, i) => (
          <span key={i} className={`h-1.5 w-3.5 rounded-full ${step.done ? "bg-lime" : "bg-current opacity-30"}`} />
        ))}
      </span>
      <span className="num">
        {done}/{steps.length}
      </span>
    </span>
  );
}

export function Tick({
  todo,
  onToggle,
  onPicture = false,
  className = "",
}: {
  todo: Todo;
  onToggle: (todo: Todo) => void;
  onPicture?: boolean;
  className?: string;
}) {
  const done = todo.status === "done";
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={done ? `Reopen “${todo.title}”` : `Mark “${todo.title}” done`}
      disabled={isPending(todo)}
      onClick={(event) => {
        event.stopPropagation();
        onToggle(todo);
      }}
      className={`group/tick grid size-11 shrink-0 place-items-center rounded-full ${className}`}
    >
      <span
        className={`grid size-7 place-items-center rounded-full border-2 transition-all duration-300 group-hover/tick:scale-110 group-active/tick:scale-90 ${
          done
            ? "border-lime bg-lime text-black"
            : onPicture
              ? "border-white/90 bg-black/25 text-white/0 group-hover/tick:text-white"
              : "border-muted/70 text-transparent group-hover/tick:border-accent group-hover/tick:text-accent"
        }`}
      >
        <CheckIcon width={15} height={15} strokeWidth={3.2} />
      </span>
    </button>
  );
}

/** Due date, reminder and repeat in one quiet line. */
export function When({ todo, timezone, now, onPicture = false }: { todo: Todo; timezone: string; now: Date; onPicture?: boolean }) {
  const done = todo.status === "done";
  const late = !done && isPast(todo.due_at, now);
  const reminder = !done && todo.remind_at && !isPast(todo.remind_at, now);
  if (done) return todo.done_at ? <span>{formatWhen(todo.done_at, timezone, now)}</span> : null;
  return (
    <>
      {todo.due_at && (
        <span
          className={
            late
              ? onPicture
                ? "rounded-full bg-[#d3163f] px-2 py-0.5 font-medium text-white"
                : "rounded-full bg-danger-soft px-2 py-0.5 font-medium text-danger"
              : ""
          }
        >
          {late && <span className="sr-only">Late, </span>}
          {formatWhen(todo.due_at, timezone, now)}
        </span>
      )}
      {reminder && (
        <span className="inline-flex items-center gap-1" title={`Reminder ${formatWhen(todo.remind_at!, timezone, now)}`}>
          <BellIcon width={14} height={14} />
          <span className="sr-only">Reminder {formatWhen(todo.remind_at!, timezone, now)}</span>
        </span>
      )}
      {todo.repeat && <RepeatIcon width={14} height={14} aria-label="Repeats" aria-hidden={false} />}
    </>
  );
}
