import { expect, it, vi } from "vitest";
import { HeartbeatRunner } from "../src/heartbeat/service.js";
import { saveSettings } from "../src/repo/settings.js";
import { testApp } from "./helpers.js";

it("runs live parts, applies valid actions around malformed ones, and leaves undo receipts", async () => {
  const { request, ctx, agents, live } = testApp();
  await request("POST", "/todos", { title: "Read the meter" });
  const unregister = ctx.heartbeat.register({
    id: "tool:example", label: "Example", detail: "Check readings", icon: "note",
    run: async ({ step }) => {
      step("read", "Checked the meter");
      return { summary: "One reading needs review", findings: [{ title: "Readings differ", detail: "Review the two entries." }] };
    },
  });
  agents.answer = () => 'Here is my plan.\n```json\n' + JSON.stringify({
    summary: "Two items need review.",
    actions: [
      { type: "todo_add", title: "Read the meter!" },
      { type: "todo_complete", todo_id: "someone else's" },
      { type: "todo_add", title: "Check the second reading", gist: "The two logs differ",
        thumb: { kind: "big", text: "2", label: "Readings" } },
      { type: "suggest", title: "Check the ledger", detail: "There might be another log." },
    ],
  }) + '\n```';
  const { body: run, status } = await request("POST", "/heartbeat/run", { parts: ["todos", "tool:example"] });
  expect(status).toBe(202);
  const details = async () => (await request("GET", `/heartbeat/runs/${run.id}`)).body;
  await vi.waitFor(async () => expect((await details()).status).toBe("done"));
  const result = await details();
  expect(result.parts).toEqual(["todos", "tool:example"]);
  expect(result.findings).toHaveLength(2);
  expect(agents.runs).toEqual([expect.objectContaining({ can: "none", role: "work" })]);
  expect(result.steps).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: "skip" }),
    expect.objectContaining({ kind: "problem", title: "Skipped action 2" }),
  ]));
  expect(live.filter((e) => e.type === "notice")).toHaveLength(1);
  const change = result.steps.find((s: { kind: string }) => s.kind === "change");
  expect((await request("POST", `/activity/${change.activity_id}/undo`)).status).toBe(200);
  expect((await request("GET", "/todos")).body).toHaveLength(1);
  const id = result.findings[0].id;
  const kept = await request("POST", `/heartbeat/findings/${id}/todo`);
  expect(kept.body).toMatchObject({ title: result.findings[0].title, id: expect.any(String), activity_id: expect.any(String) });
  expect((await request("POST", `/heartbeat/findings/${id}/todo`)).body.id).toBe(kept.body.id);
  unregister();
  expect((await request("GET", "/heartbeat/parts")).body).toHaveLength(3);
});

it("asks once for a repair, pages results, and stops even if a part does not answer", async () => {
  const { request, ctx, agents } = testApp();
  agents.answer = () => agents.runs.length === 1 ? "Unreadable plan" : '{"summary":"All clear","actions":[]}';
  const first = (await request("POST", "/heartbeat/run", { parts: ["memory"] })).body;
  await vi.waitFor(async () => expect((await request("GET", `/heartbeat/runs/${first.id}`)).body.summary).toBe("All clear"));
  expect(agents.runs).toHaveLength(2);
  ctx.heartbeat.register({ id: "tool:stuck", label: "Stuck", detail: "", icon: "note", run: () => new Promise(() => {}) });
  const second = (await request("POST", "/heartbeat/run", { parts: ["tool:stuck"] })).body;
  expect((await request("POST", "/heartbeat/run")).status).toBe(409);
  await request("POST", "/heartbeat/stop");
  await vi.waitFor(async () => expect((await request("GET", `/heartbeat/runs/${second.id}`)).body.stopped).toBe(true));
  expect((await request("GET", `/heartbeat/runs?before=${second.id}`)).body.map((row: { id: string }) => row.id)).toEqual([first.id]);
  expect(agents.runs).toHaveLength(2);
});

it("catches a recent unrun slot, respects its exclusions, and never repeats it", async () => {
  const { ctx, db, agents } = testApp();
  const runner = ctx.heartbeat as HeartbeatRunner;
  agents.answer = () => '{"summary":"All clear","actions":[]}';
  saveSettings(db, { timezone: "UTC", "heartbeat.slots": [{ time: "09:00", off: ["todos", "captures"] }] });
  runner.tick(new Date("2026-02-03T11:01:00Z"));
  expect(runner.store.runs()).toHaveLength(0);
  const now = new Date("2026-02-03T10:59:00Z");
  runner.tick(now);
  await vi.waitFor(() => expect(runner.store.runs()[0]).toMatchObject({ parts: ["memory"], status: "done", trigger: "schedule" }));
  runner.tick(now);
  expect(runner.store.runs()).toHaveLength(1);
});

it("keeps scheduled checks on when writes are off, and skips automatic tool checks when disabled", async () => {
  const { ctx, db, agents, request } = testApp();
  const runner = ctx.heartbeat as HeartbeatRunner;
  const tool = vi.fn(async () => ({ summary: "Checked the tool" }));
  runner.register({ id: "tool:example", label: "Example", detail: "", icon: "mail", run: tool });
  saveSettings(db, { timezone: "UTC", "heartbeat.slots": [{ time: "09:00", off: [] }], "auto.tools": false, "auto.heartbeat": false });
  agents.answer = () => 'Here is the plan.\n{"summary":"Review the meter","actions":[{"type":"todo_add","title":"Read the meter",},]}';
  runner.tick(new Date("2026-03-03T09:20:00Z"));
  await vi.waitFor(() => expect(runner.store.runs()[0]?.status).toBe("done"));
  expect(tool).not.toHaveBeenCalled();
  expect((await request("GET", "/todos")).body).toEqual([]);
  expect(runner.store.runs()[0]?.findings).toEqual([expect.objectContaining({ title: "Read the meter", detail: "Suggested to-do." })]);
  expect((await request("GET", "/heartbeat")).body.next_run).toBeTypeOf("string");
});

it("leaves reminders and notes alone when automatic changes are switched off during a check", async () => {
  const { ctx, db, agents, request, vault, live } = testApp();
  const runner = ctx.heartbeat as HeartbeatRunner;
  const { body: todo } = await request("POST", "/todos", { title: "Check the meter" });
  agents.answer = () => {
    saveSettings(db, { "auto.heartbeat": false });
    return JSON.stringify({
      summary: "Two things to review.",
      actions: [
        { type: "reminder_add", todo_id: todo.id, remind_at: "2027-02-03" },
        { type: "memory_append", path: "Beacon.md", text: "This is one observation." },
        { type: "todo_add", title: "Check the meter!" },
      ],
    });
  };
  runner.run(["todos"]);
  await vi.waitFor(() => expect(runner.store.runs()[0]?.status).toBe("done"));
  expect((await request("GET", "/todos")).body).toEqual([expect.objectContaining({ id: todo.id, remind_at: null })]);
  expect(vault.tree()).toEqual([]);
  expect(runner.store.runs()[0]?.findings).toEqual([
    expect.objectContaining({ title: "Reminder for Check the meter" }),
    expect.objectContaining({ title: "Add to Beacon.md" }),
  ]);
  expect(live.filter((event) => event.type === "notice")).toHaveLength(1);
});
