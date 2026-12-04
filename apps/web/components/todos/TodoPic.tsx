"use client";

import type { Todo } from "@thirdeye/contract";
import type { CSSProperties } from "react";
import { type Cover, coverOf, gistOf } from "@/lib/cover";
import { isPending } from "@/lib/hooks";
import { formatWhen, isPast } from "@/lib/time";
import { BellIcon, CheckIcon, RepeatIcon } from "../icons";

const FADE = { right: "linear-gradient(to right, transparent, black 45%)", down: "linear-gradient(to bottom, black 62%, transparent 96%)" };

/**
 * The picture behind a card. A built-in illustration is kept whole and melts into its own colour:
 * to the right of the text on wide cards, above it on the others. Photos simply fill the card.
 */
export function CoverImage({ todo, ...place }: { todo: Todo; wide?: boolean; hero?: boolean }) {
  return <CoverArtwork cover={coverOf(todo)} {...place} />;
}

export function CoverArtwork({ cover, wide = false, hero = false }: { cover: Cover; wide?: boolean; hero?: boolean }) {
  const style: CSSProperties | undefined = !cover.art
    ? undefined
    : hero
      ? undefined
    : wide
      ? { left: "auto", width: "auto", aspectRatio: "1", maskImage: FADE.right, WebkitMaskImage: FADE.right }
      : { top: "-9%", height: "auto", minHeight: "84%", aspectRatio: "1", maskImage: FADE.down, WebkitMaskImage: FADE.down };
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={cover.src} alt="" loading="lazy" draggable={false} style={style} className={hero && cover.art ? "hero-art" : undefined} />;
}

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

export type PicSize = "small" | "wide" | "tall" | "big";

const SHAPE: Record<PicSize, string> = {
  small: "",
  wide: "@2xl:col-span-2",
  tall: "row-span-2",
  big: "@2xl:col-span-2 row-span-2",
};

/** A to-do as a picture: the cover says what, the line under the title says why. */
export function TodoPic({
  todo,
  size = "small",
  timezone,
  now,
  index = 0,
  onOpen,
  onToggle,
}: {
  todo: Todo;
  size?: PicSize;
  timezone: string;
  now: Date;
  index?: number;
  onOpen: (id: string) => void;
  onToggle: (todo: Todo) => void;
}) {
  const cover = coverOf(todo);
  const gist = gistOf(todo);
  const done = todo.status === "done";
  const large = size === "big" || size === "tall";
  const side = size === "wide" || size === "big";
  return (
    <li
      className={`pic pic-lift rise ${side ? "pic-side" : ""} flex min-h-0 flex-col justify-end rounded-[1.75rem] ${SHAPE[size]} ${done ? "opacity-70 saturate-50" : ""}`}
      style={{ "--a": cover.tint, "--i": Math.min(index, 14) } as CSSProperties}
    >
      <CoverImage todo={todo} wide={side} />
      <button type="button" className="absolute inset-0 rounded-[1.75rem]" aria-label={`Open “${todo.title}”`} disabled={isPending(todo)} onClick={() => onOpen(todo.id)} />
      <Tick todo={todo} onToggle={onToggle} onPicture className="absolute! top-2 right-2" />
      <div className={`pointer-events-none relative p-4 ${size === "wide" ? "max-w-[78%]" : size === "big" ? "max-w-[68%] @2xl:p-6" : ""}`}>
        <p className={`font-medium text-balance ${size === "big" ? "line-clamp-4 text-2xl leading-[1.08] tracking-tight @2xl:text-4xl" : large ? "line-clamp-3 text-2xl leading-tight" : "line-clamp-2 text-lg leading-snug"} ${done ? "line-through" : ""}`}>
          {todo.title}
        </p>
        {gist && <p className={`mt-1 text-sm leading-snug text-white/85 ${size === "big" ? "line-clamp-3 text-lg!" : large ? "line-clamp-3" : "line-clamp-2"}`}>{gist}</p>}
        <p className="mt-2 flex min-h-5 flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-white/85">
          <When todo={todo} timezone={timezone} now={now} onPicture />
          {todo.project && <span className="max-w-40 truncate">{todo.project}</span>}
          <Steps todo={todo} />
        </p>
      </div>
    </li>
  );
}
