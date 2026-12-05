import { readFileSync, readdirSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { expect, test } from "vitest";
import { AiChats, desktopSnapshot } from "../src/aichats/index.js";
import { openDatabase } from "../src/db/index.js";
import { tempDir, testApp } from "./helpers.js";

const lines = (rows: unknown[]) => rows.map((row) => JSON.stringify(row)).join("\n");

test("chats of other AI apps are read the same way, and nothing else is", () => {
  const home = tempDir();
  const appData = path.join(home, "appdata");
  const now = new Date().toISOString();
  const fakeApiKey = ["sk", "abcdefghijklmnop1234"].join("-");
  const project = path.join(home, ".claude/projects/shop");
  mkdirSync(project, { recursive: true });
  const talk = (id: string, extra = {}) => lines([
    { type: "user", cwd: "C:\\work\\shop", entrypoint: "cli", timestamp: now, message: { content: "<system-reminder>not me</system-reminder>" } },
    { type: "user", cwd: "C:\\work\\shop", timestamp: now, message: { content: `Move ${id}` }, ...extra },
    { type: "assistant", timestamp: now, message: { content: [{ type: "thinking", thinking: "hm" }, { type: "text", text: `Done, key ${fakeApiKey} works.` }] } },
    { type: "assistant", timestamp: now, message: { content: [{ type: "text", text: "Delete the old one?" }] } },
    { type: "assistant", isSidechain: true, timestamp: now, message: { content: "helper" } },
  ]);
  writeFileSync(path.join(project, "one.jsonl"), talk("the shop"));
  writeFileSync(path.join(project, "put-away.jsonl"), talk("away"));
  writeFileSync(path.join(project, "robot.jsonl"), lines([{ type: "user", entrypoint: "sdk-ts", cwd: "x", message: { content: "robot" } }, { type: "assistant", message: { content: "ok" } }]));
  const sessions = path.join(appData, "Claude/claude-code-sessions/a/b");
  mkdirSync(sessions, { recursive: true });
  writeFileSync(path.join(sessions, "1.json"), JSON.stringify({ cliSessionId: "one", title: "The shop", cwd: "C:\\work\\shop", lastActivityAt: Date.now(), lastFocusedAt: Date.now() - 60_000 }));
  writeFileSync(path.join(sessions, "2.json"), JSON.stringify({ cliSessionId: "put-away", title: "Away", isArchived: true, lastActivityAt: Date.now() }));

  const rollout = path.join(home, "rollout.jsonl");
  writeFileSync(rollout, lines([{ type: "response_item", timestamp: now, payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Why slow?" }] } },
    { type: "response_item", timestamp: now, payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "One query per row." }] } }]));
  mkdirSync(path.join(home, ".codex"));
  const codex = new Database(path.join(home, ".codex/state_5.sqlite"));
  codex.exec("CREATE TABLE threads (id, rollout_path, updated_at INTEGER, source, cwd, title, archived INTEGER, name, first_user_message, originator); CREATE TABLE thread_read_receipts (thread_id, first_unread_turn)");
  const add = codex.prepare("INSERT INTO threads VALUES (?, ?, ?, ?, 'C:\\reports', 'Slow export', ?, NULL, '', 'cli')");
  add.run("t1", rollout, Math.floor(Date.now() / 1000), "cli", 0);
  add.run("t2", rollout, Math.floor(Date.now() / 1000), "cli", 1);
  add.run("t3", rollout, Math.floor(Date.now() / 1000), '{"subagent":{}}', 0);
  codex.exec("INSERT INTO thread_read_receipts VALUES ('t1', 'turn')");
  codex.close();

  const db = openDatabase(":memory:");
  const chats = new AiChats(db, { home, appData, local: path.join(home, "local") });
  const { apps, chats: found } = chats.list(7);
  expect(found.map(({ id, title, project, unread }) => ({ id, title, project, unread })).sort((a, b) => a.id.localeCompare(b.id))).toEqual([
    { id: "claude-code:one", title: "The shop", project: "shop", unread: true },
    { id: "codex:t1", title: "Slow export", project: "reports", unread: true },
  ]);
  expect(apps.filter((app) => app.found).map((app) => app.id)).toEqual(["claude-code", "codex"]);
  expect(chats.messages("claude-code:one")?.messages.map(({ role, text }) => [role, text])).toEqual([["you", "Move the shop"], ["ai", "Done, key [hidden] works.\n\nDelete the old one?"]]);
  expect(chats.messages("codex:t1")?.messages).toHaveLength(2);
  expect(chats.messages("codex:t2")).toBeNull();
  expect(chats.messages("../../secrets")).toBeNull();
  const snapshot = desktopSnapshot("Fixture PC", { home, appData, local: path.join(home, "local") });
  expect(snapshot.computer).toBe("Fixture PC");
  expect(snapshot.chats.map((chat) => chat.id).sort()).toEqual(["claude-code:one", "codex:t1"]);
  expect(JSON.stringify(snapshot)).not.toContain(fakeApiKey);
  expect(JSON.stringify(snapshot)).not.toMatch(/not me|sidechain/);
  db.close();
});

test("the desktop snapshot needs a login, keeps one bounded copy per computer and can be removed", async () => {
  const { request, db, config } = testApp();
  const now = new Date().toISOString();
  const first = "57f3cc45-7cf9-40cd-8d7a-e0dcb4a09e10";
  const second = "b7016514-fb33-443c-8c1d-3927d7b069da";
  const endpoint = "/desktop/ai-chats/";
  const work = {
    id: "codex:t1", app: "codex", title: "Export password: \"do not save this\"", project: "Fixture",
    at: now, unread: true, messages: [{ role: "ai", text: "Check Bearer a-token-that-should-not-appear before leaving.", at: now }],
  };
  const snapshot = { computer: "Fixture PC", chats: [work] };
  expect((await request("PUT", endpoint + first, snapshot, null)).status).toBe(401);
  expect((await request("PUT", endpoint + first, snapshot)).status).toBe(200);
  expect((await request("PUT", endpoint + second, { ...snapshot, computer: "Other PC" })).status).toBe(200);
  expect((await request("PUT", endpoint + first, { ...snapshot, chats: [{ ...work, messages: [{ ...work.messages[0]!, text: "x".repeat(1801) }] }] })).status).toBe(400);
  expect((await request("PUT", endpoint + first, { ...snapshot, extra: "x".repeat(1024 * 1024) })).status).toBe(413);

  const home = tempDir();
  const chats = new AiChats(db, { home, appData: home, local: home });
  const id = `codex:desktop:${first}:t1`;
  expect(chats.list(7, ["codex"]).chats).toEqual(expect.arrayContaining([
    expect.objectContaining({ id, computer: "Fixture PC", title: "Export [hidden]" }),
    expect.objectContaining({ id: `codex:desktop:${second}:t1`, computer: "Other PC" }),
  ]));
  expect(chats.messages(id)?.messages[0]?.text).toBe("Check [hidden] before leaving.");
  const folder = path.join(config.dataDir, "desktop-ai-chats");
  expect(readFileSync(path.join(folder, first + ".json"), "utf8")).not.toMatch(/do not save this|token-that-should-not-appear/);

  expect((await request("PUT", endpoint + first, { computer: "Fixture PC", chats: [] })).status).toBe(200);
  expect(chats.messages(id)).toBeNull();
  expect(readdirSync(folder)).toHaveLength(2);
  expect((await request("DELETE", endpoint + second, undefined, null)).status).toBe(401);
  expect((await request("DELETE", endpoint + second)).status).toBe(200);
  expect(chats.list(7).chats).toEqual([]);
  expect(readdirSync(folder)).toEqual([first + ".json"]);
});
