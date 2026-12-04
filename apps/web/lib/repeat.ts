// Repeating to-dos: labels and the next date. Rules are "daily", "weekdays", "weekly:mon,thu", "monthly:15".
import { addDays } from "./time";

export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
const NAMES: Record<string, string> = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };

/** 0 = Monday. */
export const weekday = (key: string) => (new Date(`${key}T00:00:00Z`).getUTCDay() + 6) % 7;

export function repeatLabel(rule: string | null): string {
  if (!rule) return "Does not repeat";
  if (rule === "daily") return "Every day";
  if (rule === "weekdays") return "Weekdays";
  const [kind, value = ""] = rule.split(":");
  if (kind === "weekly") return value.split(",").map((d) => NAMES[d] ?? d).join(", ");
  if (kind === "monthly") return `Monthly on ${value}`;
  return rule;
}

function matches(rule: string, key: string): boolean {
  if (rule === "daily") return true;
  if (rule === "weekdays") return weekday(key) < 5;
  const [kind, value = ""] = rule.split(":");
  if (kind === "weekly") return value.split(",").includes(DAYS[weekday(key)]!);
  if (kind === "monthly") {
    const last = new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)), 0)).getUTCDate();
    return Number(key.slice(8)) === Math.min(Number(value), last);
  }
  return false;
}

/** The first matching day after `key`, or null if the rule can't be read. */
export function nextDay(rule: string, key: string): string | null {
  for (let i = 1; i <= 62; i++) {
    const day = addDays(key, i);
    if (matches(rule, day)) return day;
  }
  return null;
}
