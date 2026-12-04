import { afterEach, beforeEach, expect, it } from "vitest";
import { openDatabase, type Db } from "../src/db/index.js";
import { createTodo, getTodo, getToday, listTodos, rollMissedTodos, updateTodo } from "../src/repo/todos.js";

const zone = "Asia/Karachi";
const friday = new Date("2026-12-04T11:00:00Z");
let db: Db;
beforeEach(() => { db = openDatabase(":memory:"); });
afterEach(() => db.close());

it("completes a repeat once, resets its steps and stage, then removes the untouched next occurrence when reopened", () => {
  const todo = createTodo(db, {
    title: "Routine", gist: "Keep it current", stage: "doing", cover: "art:routine",
    repeat: "weekdays", due_at: "2026-12-04", remind_at: "2026-12-04T10:30", steps: [{ text: "First", done: true }],
  }, zone, friday);
  const done = updateTodo(db, todo.id, { status: "done" }, zone, friday);
  updateTodo(db, todo.id, { status: "done" }, zone, friday);
  expect(done).toMatchObject({ status: "done", done_at: friday.toISOString() });
  const [next] = listTodos(db);
  expect(next).toMatchObject({
    series_id: todo.series_id, gist: todo.gist, cover: todo.cover, stage: "todo",
    due_at: "2026-12-07T18:59:59.000Z", remind_at: "2026-12-07T05:30:00.000Z", reminded_at: null,
    steps: [{ text: "First", done: false }],
  });
  updateTodo(db, todo.id, { status: "open" }, zone, friday);
  expect(listTodos(db).map(({ id }) => id)).toEqual([todo.id]);
});

it("retains an edited next occurrence when reopened and avoids making another on recompletion", () => {
  const todo = createTodo(db, { title: "Routine", repeat: "weekly:mon,thu", due_at: "2026-12-04" }, zone, friday);
  updateTodo(db, todo.id, { status: "done" }, zone, friday);
  const child = listTodos(db)[0]!;
  updateTodo(db, child.id, { gist: "the owner edited this" }, zone, friday);
  updateTodo(db, todo.id, { status: "open" }, zone, friday);
  updateTodo(db, todo.id, { status: "done" }, zone, friday);
  expect(listTodos(db).map(({ id }) => id)).toEqual([child.id]);
  expect(getTodo(db, child.id).gist).toBe("the owner edited this");
});

it("clamps monthly repeats to the last day in a short month, preserving local time across DST", () => {
  const ny = "America/New_York";
  const january = new Date("2026-01-31T16:00:00Z");
  const todo = createTodo(db, { title: "Month end", repeat: "monthly:31", due_at: "2026-01-31T09:00" }, ny, january);
  updateTodo(db, todo.id, { status: "done" }, ny, january);
  const february = listTodos(db)[0]!;
  expect(february.due_at).toBe("2026-02-28T14:00:00.000Z");
  updateTodo(db, february.id, { status: "done" }, ny, new Date("2026-02-28T16:00:00Z"));
  expect(listTodos(db)[0]?.due_at).toBe("2026-03-31T13:00:00.000Z");
});

it("rolls missed daily and weekday rows at local midnight without stacking them", () => {
  const daily = createTodo(db, { title: "Daily", repeat: "daily", due_at: "2026-12-04", remind_at: "2026-12-04" }, zone, friday);
  const weekdays = createTodo(db, { title: "Weekdays", repeat: "weekdays", remind_at: "2026-12-04" }, zone, friday);
  const midnight = new Date("2026-12-04T19:00:00.000Z");
  rollMissedTodos(db, zone, new Date(midnight.getTime() - 1));
  expect(getTodo(db, daily.id).due_at).toBe(daily.due_at);
  rollMissedTodos(db, zone, midnight);
  rollMissedTodos(db, zone, midnight);
  expect(getToday(db, zone, midnight).today[0]).toMatchObject({ id: daily.id, due_at: "2026-12-05T18:59:59.000Z" });
  expect(getTodo(db, weekdays.id)).toMatchObject({ due_at: null, remind_at: "2026-12-05T04:00:00.000Z" });
  expect(listTodos(db, { status: "all" })).toHaveLength(2);
});
