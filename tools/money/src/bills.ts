import type { Bill, BillInput, State } from "./types.ts";

const DAY = 86_400_000;
export const periods = ["once", "week", "month", "quarter", "year"] as const;
export const categories = ["home", "apps", "fun", "work", "insurance", "phone", "health", "loans", "other"] as const;
const monthsPerCycle = { month: 1, quarter: 3, year: 12 };
export const clean = (value: unknown, max: number) => typeof value === "string" ? value.trim().slice(0, max) : "";
export const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
export const shiftDays = (day: string, count: number) => new Date(Date.parse(day) + count * DAY).toISOString().slice(0, 10);
export const ownerDay = (now: number, zone: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
export const keyFor = (bill: Pick<BillInput, "name" | "currency" | "every">) =>
  [bill.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ""), bill.currency, bill.every].join(":");

export function nextDate(date: string, cycle: Bill["every"], anchor: number) {
  if (cycle === "once") return date;
  if (cycle === "week") return shiftDays(date, 7);
  const increment = monthsPerCycle[cycle];
  const [year, month] = date.split("-").map(Number) as [number, number];
  const end = new Date(Date.UTC(year, month - 1 + increment + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + increment, Math.min(anchor, end))).toISOString().slice(0, 10);
}

export function rollForward(date: string, cycle: Bill["every"], anchor: number, after: string) {
  let next = date;
  for (let i = 0; i < 550 && next <= after; i++) {
    const moved = nextDate(next, cycle, anchor);
    if (moved === next) break;
    next = moved;
  }
  return next;
}

export function validated(input: BillInput): BillInput {
  const name = clean(input?.name, 100), currency = clean(input?.currency, 3).toUpperCase(), domain = clean(input?.domain, 140);
  if (!name || typeof input.amount !== "number" || !Number.isFinite(input.amount) || input.amount < 0 || input.amount > 100_000_000 ||
    !/^[A-Z]{3}$/.test(currency) || !periods.includes(input.every) || !categories.includes(input.category) || !isDay(input.next)) {
    throw new Error("Check the name, amount, currency, repeat and next date for this bill.");
  }
  return { name, amount: input.amount, currency, every: input.every, next: input.next, category: input.category,
    domain, auto: input.auto === true, notes: clean(input.notes, 350) };
}

export const dayWords = (today: string, day: string) => {
  const away = Math.round((Date.parse(day) - Date.parse(today)) / DAY);
  if (away === 0) return "today";
  if (away === 1) return "tomorrow";
  if (away === -1) return "yesterday";
  return "on " + new Intl.DateTimeFormat("en", away > 1 && away < 7 ? { weekday: "long", timeZone: "UTC" } : { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(day));
};
export const formatAmount = (amount: number, currency: string) => new Intl.NumberFormat("en", { style: "currency", currency }).format(amount);
const round = (amount: number) => Math.round((amount + Number.EPSILON) * 100) / 100;

export function totals(bills: Bill[], currency: string, rates: Record<string, number>, today: string, anchors: Record<string, number>) {
  const active = bills.filter((bill) => bill.state === "active");
  const multiply = (bill: Bill, amount = bill.amount) => amount * (bill.currency === currency ? 1 : rates[bill.currency] ?? 0);
  const sumMonthly = (items: Bill[]) => items.reduce((sum, bill) => sum + multiply(bill) *
    { once: 0, week: 52 / 12, month: 1, quarter: 1 / 3, year: 1 / 12 }[bill.every], 0);
  const by_category = categories.map((category) => ({ category, month: round(sumMonthly(active.filter((bill) => bill.category === category))) }))
    .filter((group) => group.month > 0);
  const month = today.slice(0, 7);
  const left_this_month = round(active.reduce((sum, bill) => {
    const anchor = anchors[bill.id] ?? Number(bill.next.slice(-2));
    let day = bill.next;
    for (let i = 0; i < 7 && day.slice(0, 7) === month; i++) {
      if (day >= today) sum += multiply(bill);
      if (bill.every === "once") break;
      day = nextDate(day, bill.every, anchor);
    }
    return sum;
  }, 0));
  const months: State["months"] = [];
  const origin = new Date(today + "T00:00:00Z");
  for (let offset = -5; offset <= 0; offset++) {
    const key = new Date(Date.UTC(origin.getUTCFullYear(), origin.getUTCMonth() + offset, 1)).toISOString().slice(0, 7);
    const paid = bills.reduce((sum, bill) => sum + bill.history.filter((row) => row.day.startsWith(key))
      .reduce((amount, row) => amount + multiply(bill, row.amount), 0), 0);
    months.push({ month: key, total: round(paid + (offset === 0 ? left_this_month : 0)) });
  }
  const recurring = sumMonthly(active);
  return { month: round(recurring), year: round(recurring * 12), by_category, left_this_month, months };
}

export const billFields = {
  name: { type: "string", maxLength: 100 },
  amount: { type: "number", minimum: 0, maximum: 100_000_000 },
  currency: { type: "string", pattern: "^[A-Z]{3}$" },
  every: { type: "string", enum: periods },
  next: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
  category: { type: "string", enum: categories },
  domain: { type: "string", maxLength: 140 },
  auto: { type: "boolean" },
  notes: { type: "string", maxLength: 350 },
};
export const required = ["name", "amount", "currency", "every", "next", "category"];
