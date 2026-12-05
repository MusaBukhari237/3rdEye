// Invented bills, to show what it looks like.
import { addDays, dayOf } from "@thirdeye/tool-ui";
import type { Bill, BillInput, State } from "../types.ts";

const day = (n: number) => addDays(dayOf(), n);
const bill = (id: string, name: string, amount: number, every: Bill["every"], away: number, category: Bill["category"], domain: string, more: Partial<Bill> = {}): Bill => ({ id, name, amount, currency: "USD", every, next: day(away), category, domain, auto: true, notes: "", note: "", state: "active", history: [], ...more });
let bills: Bill[] = [
  bill("1", "City Power", 84.2, "month", 2, "home", "", { auto: false }),
  bill("2", "Rent", 1240, "month", 26, "home", ""),
  bill("3", "Netflix", 15.99, "month", 6, "fun", "netflix.com", { note: "Went up from 13.99" }),
  bill("4", "Spotify", 11.99, "month", 11, "fun", "spotify.com"),
  bill("5", "Figma", 180, "year", 9, "work", "figma.com"),
  bill("6", "Notion", 10, "month", 14, "work", "notion.so"),
  bill("7", "Dropbox", 11.99, "month", 17, "apps", "dropbox.com", { note: "You also pay for Google Drive" }),
  bill("8", "Google Drive", 2.99, "month", 19, "apps", "googledrive"),
  bill("9", "Car insurance", 410, "year", 44, "insurance", ""),
  bill("10", "Phone", 25, "month", 21, "phone", ""),
  bill("11", "Duolingo", 83.99, "year", 1, "apps", "duolingo.com", { note: "The free week ends tomorrow", auto: false }),
];
const monthly = (item: Bill) => item.amount * { once: 0, week: 52 / 12, month: 1, quarter: 1 / 3, year: 1 / 12 }[item.every];
function state(): State {
  const month = bills.reduce((sum, item) => sum + monthly(item), 0);
  const kinds = [...new Set(bills.map((item) => item.category))];
  const now = new Date(`${dayOf().slice(0, 7)}-15T00:00:00Z`);
  return {
    currency: "USD", bills, month, year: month * 12, left_this_month: 312, rates: {}, mail: true,
    months: [1470, 1392, 1395, 1810, 1401, 1576].map((total, i) => ({ month: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5 + i, 15)).toISOString().slice(0, 7), total })),
    by_category: kinds.map((category) => ({ category, month: bills.filter((item) => item.category === category).reduce((sum, item) => sum + monthly(item), 0) })),
    found: found ? [{ id: "f", name: "Audible", amount: 7.95, currency: "USD", every: "month", next: day(12), category: "fun", domain: "audible.com", why: "Three receipts in your mail, the last one on the 3rd." }] : [],
  };
}
let found = true;
const change = (id: string, patch: Partial<Bill>) => {
  bills = bills.map((item) => (item.id === id ? { ...item, ...patch } : item));
  return bills.find((item) => item.id === id)!;
};

export const demo = {
  state,
  add: (input: BillInput) => {
    const next = bill(String(Date.now()), input.name, input.amount, input.every, 0, input.category, input.domain ?? "", input as Partial<Bill>);
    bills = [...bills, next];
    return next;
  },
  update: ({ id, ...patch }: { id: string } & Partial<Bill>) => change(id, patch),
  remove: ({ id }: { id: string }) => {
    const gone = bills.find((item) => item.id === id)!;
    bills = bills.filter((item) => item.id !== id);
    return gone;
  },
  paid: ({ id }: { id: string }) => change(id, { next: day(30) }),
  read: ({ text = "" }: { text?: string }): BillInput => ({ name: /^[^,\d]+/.exec(text)?.[0].trim() || "A bill", amount: Number(/\d+(\.\d+)?/.exec(text)?.[0] ?? 0), currency: "USD", every: /year/.test(text) ? "year" : "month", next: day(30), category: "other" }),
  "found.answer": () => {
    found = false;
    return state();
  },
  look: () => new Promise<void>((resolve) => setTimeout(resolve, 900)),
};
