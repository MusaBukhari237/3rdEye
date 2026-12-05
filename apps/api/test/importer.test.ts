import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { expect, it, vi } from "vitest";
import * as recordings from "../src/importer/recording.js";
import { Importer } from "../src/importer/service.js";
import { discover, readSticky } from "../src/importer/sources.js";
import { extract, redact } from "../src/importer/text.js";
import { tempDir, testApp } from "./helpers.js";

it("discovers selected app sources from a fixture home and leaves Sticky Notes untouched", () => {
  const home = tempDir();
  const place = (name: string, text: string) => {
    const file = path.join(home, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
    return file;
  };
  place(".claude/CLAUDE.md", "# Claude global");
  place(".claude/projects/Test/memory/notes.md", "# Claude project");
  place("Projects/Test/CLAUDE.md", "# More project rules");
  place(".codex/memories/project.md", "# Codex");
  place(".hermes/memories/project.md", "# Hermes");
  place(".gemini/GEMINI.md", "# Gemini");
  place("Projects/Test/.cursor/rules/project.mdc", "# Cursor");
  place("Example notes/One.md", "# Obsidian");
  const config = path.join(home, "config");
  place("config/obsidian/obsidian.json", JSON.stringify({ vaults: { abc: { path: path.join(home, "Example notes") } } }));
  const sticky = path.join(home, "local", "Packages", "Microsoft.MicrosoftStickyNotes_8wekyb3d8bbwe", "LocalState", "plum.sqlite");
  mkdirSync(path.dirname(sticky), { recursive: true });
  const fixture = new Database(sticky);
  fixture.exec("CREATE TABLE Note (Text TEXT); INSERT INTO Note VALUES ('Check the meter');");
  fixture.close();
  const original = readFileSync(sticky);
  const sources = discover({ home, platform: "win32", env: { APPDATA: config, LOCALAPPDATA: path.join(home, "local") } });
  expect(sources.map((source) => source.name)).toEqual(["Claude Code", "Codex", "Hermes", "Gemini", "Cursor", "Obsidian: Example notes", "Sticky Notes"]);
  expect(sources[0]?.count).toBe(3);
  expect(sources.every((source) => !source.suggested)).toBe(true);
  expect(readSticky(sticky)).toEqual(["Check the meter"]);
  expect(readFileSync(sticky)).toEqual(original);
  expect(existsSync(sticky + "-journal")).toBe(false);
  expect(discover({ home, platform: "linux", env: { XDG_CONFIG_HOME: config } }).some((source) => source.kind === "obsidian")).toBe(true);
});

function zip(filename: string, contents: Buffer) {
  const name = Buffer.from(filename);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(name.length, 26);
  local.writeUInt32LE(contents.length, 18);
  local.writeUInt32LE(contents.length, 22);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50);
  central.writeUInt32LE(contents.length, 20);
  central.writeUInt32LE(contents.length, 24);
  central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12);
  end.writeUInt32LE(local.length + name.length + contents.length, 16);
  return Buffer.concat([local, name, contents, central, name, end]);
}

it("extracts exports, notebooks, Word and PDF text, and scrubs low and high entropy secrets", () => {
  const chat = Buffer.from(JSON.stringify([{ title: "Meter", mapping: {
    a: { message: { author: { role: "system" }, content: { parts: ["private instruction"] } } },
    b: { message: { author: { role: "user" }, content: { parts: ["Read the meter"] } } },
  } }]));
  expect([...extract(zip("conversations.json", chat), "ChatGPT.zip")]).toEqual([{ title: "Meter", text: "Owner: Read the meter" }]);
  expect([...extract(zip("conversations.json", Buffer.from(JSON.stringify([{ name: "Meter", chat_messages: [
    { sender: "human", text: "Read the meter" },
  ] }]))), "Claude.zip")]).toEqual([{ title: "Meter", text: "Owner: Read the meter" }]);
  const word = Buffer.from('<w:document><w:p><w:r><w:t>Meter &amp; readings</w:t></w:r></w:p></w:document>');
  expect([...extract(zip("word/document.xml", word), "Notes.docx")][0]?.text.trim()).toBe("Meter & readings");
  const pdf = Buffer.from("%PDF-1.4\n<< /Length 26 >>\nstream\nBT (Read the meter) Tj ET\nendstream\n%%EOF");
  expect([...extract(pdf, "Notes.pdf")][0]?.text.trim()).toBe("Read the meter");
  expect([...extract(zip("part.zip", zip("Page.md", Buffer.from("# Meter"))), "Notion.zip")][0]?.text).toBe("# Meter");
  expect([...extract(zip("../private.md", Buffer.from("outside")), "bad.zip")]).toEqual([]);
  expect(() => [...extract(Buffer.from("broken"), "bad.zip")]).toThrow();
  const secret = "f0A3C9j1XL2vP7rLUw7xqF8EXZ4G";
  const csv = [...extract(Buffer.from("name,password\nnotes,veryweak"), "notes.csv")][0]!.text;
  expect(csv).not.toContain("veryweak");
  const keyHeader = ["-----BEGIN", "PRIVATE KEY-----"].join(" ");
  const safe = redact(`Password=small\nUnlabeled: ${secret}\n${keyHeader}\nmark\n-----END PRIVATE KEY-----`);
  expect(safe).not.toContain("small");
  expect(safe).not.toContain(secret);
  expect(safe).not.toContain("PRIVATE KEY");
  expect(redact(safe)).toBe(safe);
});

it("saves linked notes with receipts and no secrets, and skips an identical second import", async () => {
  const { request, agents, vault, live } = testApp();
  agents.answer = ({ can, role, prompt }) => {
    expect({ can, role }).toEqual({ can: "none", role: "work" });
    expect(String(prompt)).toContain("I check the meter.");
    expect(String(prompt)).not.toContain("secret-example");
    return JSON.stringify({
      notes: [
        { title: "Meter", facts: ["I check the meter."], links: ["Workshop", "Wrong link"] },
        { title: "Workshop", facts: ["The meter is in the workshop."], links: [] },
      ],
      todos: [{ title: "Write down the reading" }], learned: "You check a meter in your workshop.",
    });
  };
  const data = { sources: [], text: "I check the meter.\npassword=secret-example" };
  expect((await request("POST", "/import", data)).status).toBe(202);
  const status = async () => (await request("GET", "/import")).body;
  await vi.waitFor(async () => expect(await status()).toMatchObject({ status: "done", read: 1, notes: 2, todos: 1 }), { timeout: 8_000 });
  const [meter, workshop] = vault.graph().nodes;
  expect(meter?.title).toBe("Meter");
  expect(vault.read(meter!.path).content).toContain("✅ I check the meter.");
  expect(vault.read(workshop!.path).content).toContain("❓ The meter is in the workshop.");
  expect(vault.graph().edges).toEqual([[meter!.path, workshop!.path]]);
  expect(live.filter((event) => event.type === "changed" && event.what === "memory")).toHaveLength(2);
  const id = (await status()).id;
  expect((await request("POST", "/import", data)).status).toBe(202);
  await vi.waitFor(async () => expect(await status()).toMatchObject({ status: "done", read: 1, notes: 0, todos: 0 }));
  expect((await status()).id).not.toBe(id);
  expect(agents.runs).toHaveLength(1);
  const activity = (await request("GET", "/activity")).body.find((row: { ref: string }) => row.ref === meter?.path);
  expect(activity).toMatchObject({ actor: "import", can_undo: true });
  expect((await request("POST", `/activity/${activity.id}/undo`)).status).toBe(200);
});

it("resumes a background import after closing and can stop a stalled model", async () => {
  const { agents, ctx, request, modules } = testApp();
  agents.answer = () => new Promise(() => {});
  await request("POST", "/import", { text: "I check the meter." });
  await vi.waitFor(() => expect(agents.runs).toHaveLength(1));
  await modules.find((module) => module.routes?.routes.some((route) => route.path === "/import/stop"))?.stop?.();
  expect((await request("GET", "/import")).body.status).toBe("running");
  const resumed = new Importer(ctx);
  try {
    resumed.start();
    await vi.waitFor(() => expect(agents.runs).toHaveLength(2));
    expect(resumed.stop()?.status).toBe("stopped");
  } finally { await resumed.close(); }
  expect((await request("GET", "/import")).body).toMatchObject({ status: "stopped" });
});

it("stores onboarding progress and creates routines without duplicates", async () => {
  const { request } = testApp();
  const saved = await request("PATCH", "/onboarding", { step: "routines" });
  expect(saved.body).toMatchObject({ step: "routines", done: false });
  expect((await request("PATCH", "/onboarding", { done: true })).body).toEqual({ step: "routines", done: true });
  const data = { items: [{ title: "Check the meter", repeat: "weekly:mon", at: "09:00" }] };
  const first = await request("POST", "/import/routines", data);
  expect(first.body).toEqual([expect.objectContaining({ repeat: "weekly:mon", remind_at: expect.any(String) })]);
  expect((await request("POST", "/import/routines", data)).body).toEqual(first.body);
});

it("imports a folder, an export and a local recording through the whole first-run API", async () => {
  const { request, ctx, agents, vault, live } = testApp();
  const folder = tempDir();
  const original = "# Beacon project\nThe workshop has a test beacon.";
  writeFileSync(path.join(folder, "Beacon.md"), original);
  writeFileSync(path.join(folder, "broken.json"), "{ not a note");
  const archive = await ctx.files.save({
    name: "Chat export.zip", mime: "application/zip",
    data: zip("conversations.json", Buffer.from(JSON.stringify([{ name: "Workshop handover", chat_messages: [
      { sender: "human", text: "I still need to write the handover." },
    ] }]))),
  });
  const recording = await ctx.files.save({ name: "Recording.webm", mime: "audio/webm", data: Buffer.from("opaque test attachment") });
  const offline = vi.spyOn(recordings, "recordingText")
    .mockResolvedValue("The beacon uses a paper log. The password is orchid-gate.");
  const remote = vi.spyOn(agents, "hear").mockRejectedValue(new Error("A connected account should never get the recording"));
  const existing = "# Beacon project\nThe owner's original project note.";
  vault.write("20-brain/projects/Beacon.md", existing);
  agents.answer = ({ prompt }) => {
    const { text } = JSON.parse(String(prompt)) as { text: string };
    expect(text).not.toContain("orchid-gate");
    if (text.includes("test beacon")) return JSON.stringify({
      notes: [{ title: "Beacon project", facts: ["The workshop has a test beacon."], links: [] }],
      todos: [], learned: "The workshop has a test beacon.",
    });
    if (text.includes("paper log")) return JSON.stringify({
      notes: [{ title: "Paper log", facts: ["The beacon uses a paper log."], links: ["Beacon project"] }],
      todos: [], learned: "The beacon uses a paper log.",
    });
    return JSON.stringify({
      notes: [], todos: [{ title: "Write the workshop handover", gist: "Leave the beacon details for the next person." }],
      learned: "The workshop handover is still open.",
    });
  };
  try {
    expect((await request("PATCH", "/onboarding", { step: "memory" })).body.step).toBe("memory");
    const input = { sources: [], folders: [folder], files: [archive.id, recording.id] };
    expect((await request("POST", "/import", input)).body.status).toBe("running");
    const current = async () => (await request("GET", "/import")).body;
    await vi.waitFor(async () => expect(await current()).toMatchObject({
      status: "done", read: 3, total: 3, notes: 2, todos: 1,
    }), { timeout: 10_000 });
    const run = await current();
    expect(run.feed).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "read", title: "Skipped broken.json" }),
      expect.objectContaining({ kind: "note", title: "Paper log" }),
      expect.objectContaining({ kind: "note", title: "Beacon project" }),
      expect.objectContaining({ kind: "todo", title: "Write the workshop handover" }),
      expect.objectContaining({ kind: "learned", title: "The beacon uses a paper log." }),
    ]));
    expect(vault.read("20-brain/projects/Beacon.md").content).toBe(existing);
    expect(readFileSync(path.join(folder, "Beacon.md"), "utf8")).toBe(original);
    expect(live.filter((event) => event.type === "changed" && event.what === "memory")).toHaveLength(2);
    expect(vault.graph().edges).toHaveLength(2);
    expect(offline).toHaveBeenCalledOnce();
    expect(remote).not.toHaveBeenCalled();
    await request("POST", "/import", input);
    await vi.waitFor(async () => expect(await current()).toMatchObject({ status: "done", read: 3, notes: 0, todos: 0 }));
    expect(agents.runs).toHaveLength(3);
  } finally {
    offline.mockRestore();
    remote.mockRestore();
  }
});
