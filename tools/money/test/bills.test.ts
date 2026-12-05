import assert from "node:assert/strict";
import test from "node:test";
import { nextDate, rollForward, totals, validated } from "../src/bills.ts";
import type { Bill } from "../src/types.ts";

test("monthly dates use the original day again after a short month", () => {
  const february = nextDate("2025-01-31", "month", 31);
  assert.equal(february, "2025-02-28");
  assert.equal(nextDate(february, "month", 31), "2025-03-31");
  assert.equal(rollForward(february, "month", 31, "2025-04-01"), "2025-04-30");
  assert.equal(nextDate("2024-02-29", "year", 29), "2025-02-28");
});

test("converts known costs and separates paid from upcoming", () => {
  const bill = (patch: Partial<Bill>): Bill => ({ id: "one", name: "Example", amount: 10, currency: "USD", every: "month",
    next: "2025-02-15", category: "apps", state: "active", domain: "", auto: false, notes: "", note: "", history: [], ...patch });
  const state = totals([bill({ history: [{ day: "2025-01-15", amount: 8 }] }),
    bill({ id: "two", next: "2025-02-20", currency: "EUR", every: "once", amount: 10 })], "USD", { EUR: 1.1 }, "2025-02-01", {});
  assert.equal(state.month, 10);
  assert.equal(state.year, 120);
  assert.equal(state.left_this_month, 21);
  assert.deepEqual(state.months.slice(-2), [{ month: "2025-01", total: 8 }, { month: "2025-02", total: 21 }]);
});

test("rejects impossible dates, negative amounts and unknown repeating rules", () => {
  const bill = { name: "Sample", amount: 15, currency: "USD", every: "month", next: "2025-02-28", category: "apps" } as const;
  assert.equal(validated(bill).amount, 15);
  assert.throws(() => validated({ ...bill, next: "2025-02-31" }));
  assert.throws(() => validated({ ...bill, amount: -5 }));
  assert.throws(() => validated({ ...bill, currency: "US" }));
});
