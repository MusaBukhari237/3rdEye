// Time helpers. Data is ISO 8601 UTC; the UI reads and writes wall time in the settings time zone.

/** Until the saved time zone is known, the one of this device. */
export const DEFAULT_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** A due time of 23:59 means "any time that day"; the UI hides the clock for it. */
export const END_OF_DAY = { hour: 23, minute: 59 } as const;

export interface WallTime {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz) return false;
  try {
    formatter(tz);
    return true;
  } catch {
    return false;
  }
}

export function safeTimeZone(tz: unknown): string {
  return isValidTimeZone(tz) ? tz : DEFAULT_TZ;
}

export function wallTime(date: Date, tz: string): WallTime {
  const map: Record<string, number> = {};
  for (const part of formatter(tz).formatToParts(date)) {
    if (part.type !== "literal") map[part.type] = Number(part.value);
  }
  return { year: map.year!, month: map.month!, day: map.day!, hour: map.hour!, minute: map.minute! };
}

/** Offset (ms) of the zone at the given instant: wall clock minus UTC. */
function offsetAt(ms: number, tz: string): number {
  const minuteMs = Math.floor(ms / 60_000) * 60_000;
  const w = wallTime(new Date(minuteMs), tz);
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute) - minuteMs;
}

export function zonedToUtc(w: WallTime, tz: string): Date {
  const target = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);
  const first = target - offsetAt(target, tz);
  // Second pass handles instants close to a DST change.
  return new Date(target - offsetAt(first, tz));
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "2026-12-01" for the day this instant falls on in the zone. */
export function dayKey(date: Date, tz: string): string {
  const w = wallTime(date, tz);
  return `${w.year}-${pad(w.month)}-${pad(w.day)}`;
}

export function addDays(key: string, days: number): string {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10);
}

export function atTime(key: string, hour: number, minute: number, tz: string): Date {
  const [year, month, day] = key.split("-").map(Number);
  return zonedToUtc({ year: year!, month: month!, day: day!, hour, minute }, tz);
}

/** Value for <input type="datetime-local">, in the zone. */
export function isoToLocalInput(iso: string | null | undefined, tz: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const w = wallTime(date, tz);
  return `${w.year}-${pad(w.month)}-${pad(w.day)}T${pad(w.hour)}:${pad(w.minute)}`;
}

/** Reads a datetime-local value as wall time in the zone and returns ISO UTC. */
export function localInputToIso(value: string, tz: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [number, number, number, number, number];
  // Half-typed years such as 0002 are not real input yet.
  if (year < 1970 || month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  const date = zonedToUtc({ year, month, day, hour, minute }, tz);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function endOfToday(now: Date, tz: string): string {
  return atTime(dayKey(now, tz), END_OF_DAY.hour, END_OF_DAY.minute, tz).toISOString();
}

export type ReminderPreset = "1h" | "tonight" | "tomorrow";

/** Returns null when the preset is already in the past ("tonight" after 9pm). */
export function reminderPreset(preset: ReminderPreset, now: Date, tz: string): string | null {
  if (preset === "1h") {
    return new Date(Math.ceil((now.getTime() + 3_600_000) / 60_000) * 60_000).toISOString();
  }
  const today = dayKey(now, tz);
  if (preset === "tonight") {
    const at = atTime(today, 21, 0, tz);
    return at.getTime() > now.getTime() ? at.toISOString() : null;
  }
  return atTime(addDays(today, 1), 9, 0, tz).toISOString();
}

export function formatTime(date: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" })
    .format(date)
    .replace(/ /g, " ");
}

/** "Today", "Tomorrow 9:00 AM", "Mon, 5 Jan", "5 Jan 2027". */
export function formatWhen(iso: string, tz: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const key = dayKey(date, tz);
  const today = dayKey(now, tz);
  let day: string;
  if (key === today) day = "Today";
  else if (key === addDays(today, 1)) day = "Tomorrow";
  else if (key === addDays(today, -1)) day = "Yesterday";
  else {
    const sameYear = key.slice(0, 4) === today.slice(0, 4);
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
    }).formatToParts(date);
    const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
    const month = get("month").slice(0, 3);
    day = sameYear ? `${get("weekday")} ${get("day")} ${month}` : `${get("day")} ${month} ${get("year")}`;
  }
  const w = wallTime(date, tz);
  if (w.hour === END_OF_DAY.hour && w.minute === END_OF_DAY.minute) return day;
  return `${day} ${formatTime(date, tz)}`;
}

export function isPast(iso: string | null, now: Date = new Date()): boolean {
  return !!iso && new Date(iso).getTime() < now.getTime();
}
