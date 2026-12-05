import type { ToolBrowser } from "@thirdeye/tool-sdk";

const host = () => (globalThis as unknown as { te?: ToolBrowser }).te?.environment;
const made = new Map<string, Intl.DateTimeFormat>();
function format(options: Intl.DateTimeFormatOptions, zone = host()?.timezone) {
  const key = JSON.stringify(options) + zone;
  const found = made.get(key) ?? new Intl.DateTimeFormat(host()?.language || "en", { timeZone: zone, ...options });
  made.set(key, found);
  return found;
}
/** YYYY-MM-DD where the owner is. */
export function dayOf(at: string | Date = new Date()) {
  const parts = format({ year: "numeric", month: "2-digit", day: "2-digit", calendar: "gregory", numberingSystem: "latn" }).formatToParts(new Date(at));
  const part = (type: string) => parts.find((item) => item.type === type)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}
export const addDays = (day: string, count: number) => new Date(Date.parse(`${day}T00:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
export const clock = (at: string | Date) => format({ hour: "numeric", minute: "2-digit" }).format(new Date(at));
/** Minutes since midnight where the owner is. */
export function minuteOf(at: string | Date) {
  const parts = format({ hour: "2-digit", minute: "2-digit", hourCycle: "h23", numberingSystem: "latn" }).formatToParts(new Date(at));
  const part = (type: string) => Number(parts.find((item) => item.type === type)!.value);
  return part("hour") * 60 + part("minute");
}
/** The moment it is that time on that day where the owner is. */
export function at(day: string, minute: number): Date {
  const wall = Date.parse(`${day}T00:00:00Z`) + minute * 60_000;
  // Two rounds are enough around a clock change.
  let guess = wall;
  for (let i = 0; i < 2; i++) {
    const seen = new Date(guess);
    guess += wall - (Date.parse(`${dayOf(seen)}T00:00:00Z`) + minuteOf(seen) * 60_000);
  }
  return new Date(guess);
}
/** A day by itself: Today, Tomorrow, Friday, 12 May. */
export function dayName(day: string, long = false) {
  const away = daysBetween(dayOf(), day);
  if (away === 0) return "Today";
  if (away === 1) return "Tomorrow";
  if (away === -1) return "Yesterday";
  if (away > 1 && away < 7) return weekday(day, "long");
  return format({ day: "numeric", month: long ? "long" : "short", ...(Math.abs(away) > 300 ? { year: "numeric" } : {}) }, "UTC").format(new Date(`${day}T12:00:00Z`));
}
export const weekday = (day: string, style: "short" | "long" = "short") => format({ weekday: style }, "UTC").format(new Date(`${day}T12:00:00Z`));
export const monthName = (day: string, short = false) => format(short ? { month: "short" } : { month: "long", year: "numeric" }, "UTC").format(new Date(`${day.slice(0, 7)}-15T12:00:00Z`));
/** now, 5 min, 14:20, Yesterday, Tue, 12 May */
export function ago(moment: string) {
  const minutes = (Date.now() - Date.parse(moment)) / 60_000;
  if (minutes < 1) return "now";
  if (minutes < 60) return `${Math.floor(minutes)} min`;
  const day = dayOf(moment);
  const away = daysBetween(day, dayOf());
  if (away === 0) return clock(moment);
  if (away > 1 && away < 7) return weekday(day);
  return dayName(day);
}
/** For after a verb: "Checked just now", "Checked 6 min ago", "Checked at 14:20". */
export function when(moment: string) {
  const text = ago(moment);
  if (text === "now") return "just now";
  if (text.endsWith(" min")) return `${text} ago`;
  return dayOf(moment) === dayOf() ? `at ${text}` : text.toLowerCase() === "yesterday" ? "yesterday" : `on ${text}`;
}
export const money = (amount: number, currency: string, digits?: number) =>
  new Intl.NumberFormat(host()?.language || "en", {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: digits ?? (Number.isInteger(amount) ? 0 : 2),
    maximumFractionDigits: digits ?? 2,
  }).format(amount);
export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString(host()?.language || "en")} ${n === 1 ? one : many}`;
export const fileSize = (bytes: number) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${(bytes / 1e6).toFixed(1)} MB`);
export const duration = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
export const hours = (minutes: number) => (minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60}` : ""}`);
