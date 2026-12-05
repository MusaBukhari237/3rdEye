import assert from "node:assert/strict";
import test from "node:test";
import { elapsed, summarize } from "../src/server.ts";

test("pausing freezes the timer and previously paused time does not count", () => {
  const start = Date.parse("2025-12-05T11:00:00Z");
  const run = { id: "1", title: "Read", todo_id: "", minutes: 25, started: new Date(start).toISOString(),
    paused_at: new Date(start + 120_000).toISOString(), paused_ms: 30_000 };
  assert.equal(elapsed(run, start + 900_000), 90_000);
});

test("counts a session on the owner's day and keeps a streak across midnight", () => {
  const zone = "Asia/Karachi";
  const now = Date.parse("2025-12-05T20:01:00Z");
  const state = summarize({ run: null, last_minutes: 0, recent: [
    { id: "1", title: "Read", at: "2025-12-05T19:00:00Z", minutes: 15, finished: true, note: "" },
    { id: "2", title: "Write", at: "2025-12-05T18:00:00Z", minutes: 20, finished: true, note: "" },
  ] }, zone, now, 25);
  assert.equal(state.today, 15);
  assert.equal(state.streak, 2);
  assert.equal(state.last_minutes, 25);
  assert.deepEqual(state.week.slice(-2), [{ day: "2025-12-05", minutes: 20 }, { day: "2025-12-06", minutes: 15 }]);
});
