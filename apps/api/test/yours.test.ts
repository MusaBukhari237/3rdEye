import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import { expect, test } from "vitest";
import { zip } from "../src/core/zip.js";
import { openDatabase } from "../src/db/index.js";
import { startOverIfAsked } from "../src/modules/yours.js";
import { createTodo, listTodos } from "../src/repo/todos.js";
import { getSettings, saveSettings } from "../src/repo/settings.js";
import { tempDir, testConfig } from "./helpers.js";

/** Reads a zip by its directory, the way other programs do. */
function unzip(data: Buffer) {
  const end = data.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
  const files: Record<string, string> = {};
  let at = data.readUInt32LE(end + 16);
  for (let i = 0; i < data.readUInt16LE(end + 10); i++) {
    const [method, packed, name, start] = [data.readUInt16LE(at + 10), data.readUInt32LE(at + 20), data.readUInt16LE(at + 28), data.readUInt32LE(at + 42)];
    const from = start + 30 + data.readUInt16LE(start + 26) + data.readUInt16LE(start + 28);
    const body = data.subarray(from, from + packed);
    files[data.toString("utf8", at + 46, at + 46 + name)] = (method ? inflateRawSync(body) : body).toString();
    at += 46 + name + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
  }
  return files;
}

test("a zip opens again, also with the same name twice", async () => {
  const parts: Buffer[] = [];
  const long = "words ".repeat(500);
  for await (const part of zip([{ name: "Memory/Ünï.md", data: () => long }, { name: "a.png", data: () => Buffer.from("x") }, { name: "a.png", data: () => Buffer.from("y") }])) parts.push(part);
  expect(unzip(Buffer.concat(parts))).toEqual({ "Memory/Ünï.md": long, "a.png": "x", "a 2.png": "y" });
});

test("starting over clears the workspace, keeps the choices and loses nothing", () => {
  const dir = tempDir();
  const config = testConfig({ dataDir: path.join(dir, "data"), vaultDir: path.join(dir, "vault") });
  const db = openDatabase(path.join(config.dataDir, "home.db"));
  createTodo(db, { title: "Old" }, "UTC");
  saveSettings(db, { "owner.name": "Sam", onboarding: { done: true, step: "done" } });
  db.prepare("INSERT INTO connections (id, kind, created_at) VALUES ('codex', 'codex', '')").run();
  mkdirSync(path.join(config.vaultDir, ".obsidian"), { recursive: true });
  writeFileSync(path.join(config.vaultDir, "note.md"), "hello");

  startOverIfAsked(config, db);
  expect(listTodos(db, { status: "all" })).toHaveLength(1);

  writeFileSync(path.join(config.dataDir, "start-over.json"), JSON.stringify({ at: "2026-01-02T03:04:05.000Z" }));
  startOverIfAsked(config, db);
  expect(listTodos(db, { status: "all" })).toHaveLength(0);
  expect(getSettings(db)).toMatchObject({ "owner.name": "Sam", onboarding: { done: false } });
  expect(db.prepare("SELECT id FROM connections").all()).toHaveLength(1);
  expect(readdirSync(config.vaultDir)).toEqual([".obsidian"]);
  const backup = path.join(config.dataDir, "backups", "2026-01-02-03-04-05");
  expect(readFileSync(path.join(backup, "Memory", "note.md"), "utf8")).toBe("hello");
  const old = openDatabase(path.join(backup, "home.db"));
  expect(listTodos(old, { status: "all" })[0]?.title).toBe("Old");
  old.close();
  expect(existsSync(path.join(config.dataDir, "start-over.json"))).toBe(false);
  db.close();
});
