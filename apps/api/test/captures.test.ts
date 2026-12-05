import { expect, it, vi } from "vitest";
import { AgentError } from "../src/context.js";
import { saveSettings } from "../src/repo/settings.js";
import { testApp } from "./helpers.js";

it("saves before AI is available, then records work and links the actual to-do", async () => {
  const { request, ctx, agents, modules } = testApp();
  agents.model = null;
  for (const module of modules) if (module.skills?.some((skill) => skill.name === "capture_done")) module.start?.();
  const voice = await ctx.files.save({ data: Buffer.from("fixture"), name: "note.webm", mime: "audio/webm" });
  const document = await ctx.files.save({ data: Buffer.from("fixture"), name: "notes.pdf", mime: "application/pdf" });
  const { body: capture } = await request("POST", "/captures", { files: [voice.id, document.id] });
  expect(capture).toMatchObject({ status: "new", kind: "mixed" });
  expect(agents.runs).toEqual([]);
  agents.answer = async ({ who, skills, can, prompt }) => {
    expect(can).toBe("thirdeye");
    expect(skills).toContain("capture_done");
    expect(JSON.stringify(prompt)).toContain("what was said");
    expect(JSON.stringify(prompt)).toContain("what is in it");
    const skill = (name: string) => ctx.skills.list().find((skill) => skill.name === name)!;
    await skill("todo_add").run({ title: "Take meter readings" }, who);
    await skill("capture_done").run({ title: "Readings", note: "Saved a to-do." }, who);
    return "";
  };
  agents.model = "fake/model";
  ctx.live.changed("agents");
  await vi.waitFor(async () => expect((await request("GET", "/captures?status=done")).body).toEqual([
    expect.objectContaining({ id: capture.id, transcript: "what was said", links: [
      expect.objectContaining({ kind: "todo", title: "Take meter readings" }),
    ] }),
  ]));
});

it("keeps explicit saves quiet, retries limits, and clears a working row after a crash", async () => {
  const { request, ctx, db, agents, modules } = testApp();
  const locked = await request("POST", "/captures", { content: "Interrupted" });
  db.prepare("UPDATE captures SET status = 'working' WHERE id = ?").run(locked.body.id);
  await request("POST", "/captures", { content: "Keep only", process: false });
  const run = await request("POST", "/captures", { content: "Handle later" });
  let tries = 0;
  agents.answer = async ({ who }) => {
    if (tries++ === 0) throw new AgentError("The limit resets soon.", new Date(Date.now() + 8_000));
    await ctx.skills.list().find((skill) => skill.name === "capture_ask")!.run({ question: "Which meter?" }, who);
    return "";
  };
  modules.find((module) => module.skills?.some((skill) => skill.name === "capture_done"))!.start?.();
  await vi.waitFor(() => expect(db.prepare("SELECT status FROM captures WHERE id = ?").pluck().get(run.body.id)).toBe("failed"));
  expect((await request("GET", "/captures?status=failed")).body).toHaveLength(2);
  expect(agents.runs).toHaveLength(1);
  db.prepare("UPDATE captures SET retry_at = ? WHERE id = ?").run(new Date(0).toISOString(), run.body.id);
  ctx.live.changed("agents");
  await vi.waitFor(async () => expect((await request("GET", "/captures?status=waiting")).body).toEqual([
    expect.objectContaining({ id: run.body.id, note: "Which meter?" }),
  ]));
  expect((await request("GET", "/captures?status=new")).body).toEqual([expect.objectContaining({ content: "Keep only" })]);
});

it("deduplicates repeated submissions, validates attachments, and can undo merges", async () => {
  const { request } = testApp();
  const first = await request("POST", "/captures", { kind: "link", content: "https://example.test/" });
  const duplicate = await request("POST", "/captures", { content: " https://example.test/ " });
  expect(duplicate.body).toEqual(first.body);
  expect(first.body.kind).toBe("link");
  const other = await request("POST", "/captures", { content: "Different words" });
  const merged = await request("POST", "/captures/merge", { ids: [first.body.id, other.body.id] });
  expect(merged.body.content).toBe("https://example.test/\n\nDifferent words");
  expect((await request("GET", "/captures?q=different")).body).toHaveLength(1);
  expect((await request("POST", `/activity/${merged.body.activity_id}/undo`)).status).toBe(200);
  expect((await request("GET", "/captures")).body).toHaveLength(2);
  expect((await request("POST", "/captures", { files: ["01AAAAAAAAAAAAAAAAAAAAAAAA"] })).status).toBe(404);
});

it("lets the owner process one capture with a chosen model and take all its words and files to chat", async () => {
  const { request, ctx, agents, db, modules } = testApp();
  saveSettings(db, { "auto.captures": false });
  modules.find((module) => module.skills?.some((skill) => skill.name === "capture_done"))!.start?.();
  const note = await ctx.files.save({ data: Buffer.from("fixture"), mime: "text/plain", name: "note.txt" });
  const { body: capture } = await request("POST", "/captures", { content: "Please check this note", files: [note.id] });
  expect(agents.runs).toEqual([]);
  agents.answer = async (run) => {
    if (run.who.actor === "capture") {
      expect(run.model).toBe("fake/second");
      await ctx.skills.list().find((skill) => skill.name === "capture_done")!
        .run({ title: "Check the note", note: "Ready to review." }, run.who);
    }
    return "OK";
  };
  expect((await request("POST", `/captures/${capture.id}/process`, { model: "fake/second" })).status).toBe(202);
  await vi.waitFor(async () => expect((await request("GET", "/captures?status=done")).body).toHaveLength(1));
  const { body: chat } = await request("POST", `/captures/${capture.id}/chat`);
  expect(chat).toMatchObject({ origin: "capture" });
  const history = await request("GET", `/chat/sessions/${chat.id}`);
  expect(history.body.messages[0].parts).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: "text", text: expect.stringContaining("Please check this note") }),
    expect.objectContaining({ type: "file", file: note }),
  ]));
});
