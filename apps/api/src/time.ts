/** Timezone helpers. Everything is stored as ISO 8601 UTC; the user's timezone only matters at the edges. */

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let cached = formatters.get(timeZone);
  if (!cached) {
    cached = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, cached);
  }
  return cached;
}

/** The wall-clock reading in `timeZone` at the instant `date`. */
export function wallClock(date: Date, timeZone: string): WallClock {
  const parts: Record<string, number> = {};
  for (const part of formatter(timeZone).formatToParts(date)) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return {
    year: parts.year!,
    month: parts.month!,
    day: parts.day!,
    hour: parts.hour! % 24,
    minute: parts.minute!,
    second: parts.second!,
    millisecond: date.getUTCMilliseconds(),
  };
}

const asUtcMillis = (w: WallClock) =>
  Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second, w.millisecond);

/** Offset of `timeZone` from UTC at the instant `date`, in milliseconds (positive east of Greenwich). */
export function zoneOffsetMs(date: Date, timeZone: string): number {
  return asUtcMillis(wallClock(date, timeZone)) - date.getTime();
}

/** The instant at which clocks in `timeZone` show `wall`. */
export function zonedToUtc(wall: WallClock, timeZone: string): Date {
  const target = asUtcMillis(wall);
  const first = target - zoneOffsetMs(new Date(target), timeZone);
  // A second pass settles instants that fall near a daylight-saving change.
  return new Date(target - zoneOffsetMs(new Date(first), timeZone));
}

/** Start of the local day containing `now`, and start of the next one. */
export function localDayBounds(now: Date, timeZone: string): { start: Date; end: Date } {
  const today = wallClock(now, timeZone);
  const midnight = { ...today, hour: 0, minute: 0, second: 0, millisecond: 0 };
  const next = new Date(Date.UTC(today.year, today.month - 1, today.day + 1));
  return {
    start: zonedToUtc(midnight, timeZone),
    end: zonedToUtc(
      { ...midnight, year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate() },
      timeZone,
    ),
  };
}

const DATE_INPUT =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?)?$/i;

/**
 * Turn a date typed by a person or an agent into an ISO UTC instant.
 * With an offset (or Z) it is taken as written. Without one it is read in `timeZone`.
 * A bare date gets the time `dateOnlyTime`. Returns null when the input is not a valid date.
 */
export function parseDateInput(
  input: string,
  timeZone: string,
  dateOnlyTime: { hour: number; minute: number; second: number },
): string | null {
  const match = DATE_INPUT.exec(input.trim());
  if (!match) return null;
  const [, y, mo, d, h, mi, s, fraction, offset] = match;
  const wall: WallClock = {
    year: Number(y),
    month: Number(mo),
    day: Number(d),
    hour: h === undefined ? dateOnlyTime.hour : Number(h),
    minute: h === undefined ? dateOnlyTime.minute : Number(mi),
    second: h === undefined ? dateOnlyTime.second : Number(s ?? 0),
    millisecond: fraction ? Number(fraction.padEnd(3, "0").slice(0, 3)) : 0,
  };
  const check = new Date(asUtcMillis(wall));
  const valid =
    check.getUTCFullYear() === wall.year &&
    check.getUTCMonth() === wall.month - 1 &&
    check.getUTCDate() === wall.day &&
    wall.hour < 24 &&
    wall.minute < 60 &&
    wall.second < 60;
  if (!valid) return null;

  if (!offset) return zonedToUtc(wall, timeZone).toISOString();
  let offsetMinutes = 0;
  if (offset.toUpperCase() !== "Z") {
    const sign = offset.startsWith("-") ? -1 : 1;
    const digits = offset.slice(1).replace(":", "").padEnd(4, "0");
    const hours = Number(digits.slice(0, 2));
    const minutes = Number(digits.slice(2, 4));
    if (hours > 14 || minutes > 59) return null;
    offsetMinutes = sign * (hours * 60 + minutes);
  }
  return new Date(asUtcMillis(wall) - offsetMinutes * 60_000).toISOString();
}

/** What an agent needs to know about "now": the instant and how it reads where the user is. */
export function describeNow(now: Date, timeZone: string) {
  const offsetMinutes = Math.round(zoneOffsetMs(now, timeZone) / 60_000);
  const sign = offsetMinutes < 0 ? "-" : "+";
  const pad = (n: number) => String(n).padStart(2, "0");
  const abs = Math.abs(offsetMinutes);
  const w = wallClock(now, timeZone);
  const utcOffset = `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
  return {
    utc: now.toISOString(),
    timezone: timeZone,
    utc_offset: utcOffset,
    local: `${w.year}-${pad(w.month)}-${pad(w.day)}T${pad(w.hour)}:${pad(w.minute)}:${pad(w.second)}${utcOffset}`,
    date: `${w.year}-${pad(w.month)}-${pad(w.day)}`,
    weekday: new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long" }).format(now),
  };
}
