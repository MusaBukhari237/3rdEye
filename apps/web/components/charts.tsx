import type { CSSProperties } from "react";
import type { DayStat } from "@/lib/stats";

/** Seven tall pills, one per day. Today is the solid one. */
export function PillBars({ days }: { days: DayStat[] }) {
  const max = Math.max(4, ...days.map((d) => d.done));
  return (
    <ul className="flex h-full min-h-32 items-stretch gap-2">
      {days.map((day, i) => (
        <li key={day.key} className="flex min-w-0 flex-1 flex-col items-center gap-2">
          <div className="relative w-full max-w-14 flex-1 overflow-hidden rounded-full bg-surface-2" title={`${day.label}: ${day.done} done`}>
            <div
              className={`absolute inset-x-0 bottom-0 flex origin-bottom animate-[grow-y_0.9s_var(--ease)_backwards] items-start justify-center rounded-full pt-2 text-sm font-medium ${
                day.today ? "bg-ink text-ink-fg" : "bg-linear-to-t from-[#1f5bff] to-[#16b6dd] text-white"
              }`}
              // Never shorter than a circle, so an empty day still reads as a day.
              style={{ height: `max(2.25rem, ${(day.done / max) * 100}%)`, animationDelay: `${i * 60}ms`, opacity: day.done ? 1 : 0.28 } as CSSProperties}
            >
              <span className="num">{day.done}</span>
              <span className="sr-only"> done on {day.label}</span>
            </div>
          </div>
          <span aria-hidden="true" className={`text-xs ${day.today ? "font-semibold text-fg" : "text-muted"}`}>
            {day.today ? "Today" : day.label}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** One bar split by share. Empty parts are left out. */
export function SplitBar({ parts, label }: { parts: { value: number; color: string }[]; label: string }) {
  const shown = parts.filter((p) => p.value > 0);
  return (
    <div role="img" aria-label={label} className="flex h-3 gap-1">
      {shown.length === 0 && <span className="flex-1 rounded-full bg-surface-2" />}
      {shown.map((part, i) => (
        <span key={i} className="rounded-full transition-[flex-grow] duration-700 ease-[var(--ease)]" style={{ flexGrow: part.value, background: part.color }} />
      ))}
    </div>
  );
}

/** Seven small dots for a routine, oldest first. */
export function WeekDots({ week }: { week: boolean[] }) {
  const done = week.filter(Boolean).length;
  return (
    <span role="img" aria-label={`Done ${done} of the last 7 days`} className="flex gap-1">
      {week.map((day, i) => (
        <span key={i} className={`h-4 w-1.5 rounded-full ${day ? "bg-lime" : "bg-surface-2"}`} />
      ))}
    </span>
  );
}
