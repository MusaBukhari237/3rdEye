import { localDayBounds, wallClock, zonedToUtc } from "../time.js";

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

function calendarDay(now: Date, timeZone: string): Date {
  const { year, month, day } = wallClock(now, timeZone);
  return new Date(Date.UTC(year, month - 1, day));
}

export function repeatDay(rule: string, now: Date, timeZone: string): Date {
  const day = calendarDay(now, timeZone);
  day.setUTCDate(day.getUTCDate() + 1);
  const [interval, pattern] = rule.split(":");
  const matches = () => {
    const weekday = day.getUTCDay();
    switch (interval) {
      case "daily": return true;
      case "weekdays": return weekday >= 1 && weekday <= 5;
      case "weekly": return pattern!.split(",").includes(DAYS[weekday]!);
      case "monthly": {
        const last = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate();
        return day.getUTCDate() === Math.min(Number(pattern), last);
      }
      default: throw new Error("Invalid repeat rule");
    }
  };
  while (!matches()) day.setUTCDate(day.getUTCDate() + 1);
  return day;
}

export function onDay(instant: string | null, day: Date, timeZone: string): string | null {
  if (!instant) return null;
  return zonedToUtc({
    ...wallClock(new Date(instant), timeZone),
    year: day.getUTCFullYear(),
    month: day.getUTCMonth() + 1,
    day: day.getUTCDate(),
  }, timeZone).toISOString();
}

export function missedDay(now: Date, timeZone: string): { before: string; target: Date } {
  return { before: localDayBounds(now, timeZone).start.toISOString(), target: calendarDay(now, timeZone) };
}
