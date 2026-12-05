import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { expect, it } from "vitest";
import { openDatabase } from "../src/db/index.js";
import { MIGRATIONS } from "../src/db/migrations.js";
import { getSettings } from "../src/repo/settings.js";
import { getTodo } from "../src/repo/todos.js";
import { undoActivity } from "../src/repo/activity.js";
import { MemoryVault } from "../src/memory/vault.js";

it("migrates a populated v1 file without changing existing rows and settings", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "thirdeye-v1-"));
  const file = path.join(dir, "original.db");
  try {
    const old = new Database(file);
    old.exec(MIGRATIONS[0]!);
    old.pragma("user_version = 1");
    const date = "2026-11-01T10:00:00.000Z";
    old.exec(`
      INSERT INTO todos (id,title,description,status,created_at,updated_at,done_at,remind_at,reminded_at)
      VALUES ('t','Keep this','Existing context','done','${date}','${date}','${date}','${date}','${date}');
      INSERT INTO captures (id,kind,content,created_at) VALUES ('c','text','Existing capture','${date}');
      INSERT INTO library_items (id,url,platform,status,created_at,updated_at,attempts)
      VALUES ('l','https://example.test/','web','filing','${date}','${date}',2);
      INSERT INTO settings VALUES ('timezone','"Europe/London"');
      INSERT INTO push_subscriptions VALUES ('p','https://example.test/endpoint','fixture','fixture','${date}');
      INSERT INTO chat_sessions VALUES ('s','hq','${date}');
    `);
    const tables = ["todos", "captures", "library_items", "settings", "push_subscriptions", "chat_sessions"];
    const before = tables.map((table) => [table, old.prepare(`SELECT * FROM ${table}`).get() as Record<string, unknown>] as const);
    old.close();
    const db = openDatabase(file);
    try {
      expect(db.pragma("user_version", { simple: true })).toBe(MIGRATIONS.length);
      for (const [table, row] of before) {
        // Captures lost their kind: it is worked out from what is in them.
        if (table === "captures") delete (row as { kind?: string }).kind;
        expect(db.prepare(`SELECT * FROM ${table}`).get()).toMatchObject(table === "todos" ? { ...row, source: "me" } : row);
      }
      expect(getTodo(db, "t")).toMatchObject({
        title: "Keep this", gist: "", stage: "todo", cover: "", steps: [], repeat: null, series_id: null,
        done_at: date, reminded_at: date,
      });
      expect(getSettings(db)).toMatchObject({ timezone: "Europe/London", "heartbeat.slots": [{ time: "09:00", off: [] }, { time: "18:00", off: [] }], "owner.name": "" });
      expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("keeps v2 columns, indexes, triggers, references and undo snapshots through the owner migration", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "thirdeye-v2-"));
  const file = path.join(dir, "original.db");
  try {
    const old = new Database(file);
    old.exec(MIGRATIONS[0] + MIGRATIONS[1]);
    old.pragma("user_version = 2");
    old.exec(`
      ALTER TABLE todos ADD COLUMN extra BLOB;
      INSERT INTO todos
        (rowid,id,title,description,created_at,updated_at,gist,stage,cover,link_cover,steps,repeat,series_id,repeat_parent,revision,extra)
        VALUES (42,'t','Edited','musa remains in user-authored text','a','b','g','doing','art:bill','/files/one','[]','daily','s','parent',3,X'01');
      INSERT INTO todos (id,title,source,created_at,updated_at) VALUES ('other','Other','hq','a','b');
      INSERT INTO settings VALUES ('owner.name','"Example Owner"');
      CREATE TABLE links (todo TEXT REFERENCES todos(id) ON DELETE CASCADE);
      INSERT INTO links VALUES ('t');
      CREATE VIEW linked_todos AS SELECT id, source FROM todos;
      CREATE TABLE audit (title TEXT);
      CREATE TRIGGER audit_todo AFTER UPDATE OF title ON todos BEGIN INSERT INTO audit VALUES (new.title); END;
      CREATE INDEX todos_extra ON todos (extra);
    `);
    const fullRow = old.prepare("SELECT rowid, * FROM todos WHERE id = 't'").get() as Record<string, unknown>;
    old.exec("INSERT INTO todos (id,title,created_at,updated_at) VALUES ('undo','Edited','a','a')");
    const after = old.prepare("SELECT * FROM todos WHERE id = 'undo'").get() as Record<string, unknown>;
    const changes = JSON.stringify({ before: { undo: { ...after, title: "Original" } }, after: { undo: after } });
    old.prepare("INSERT INTO activity VALUES ('activity','a','musa','todo','update','Edited','undo',NULL,'chat',?)").run(changes);
    const schemaObjects = old.prepare("SELECT name FROM sqlite_schema WHERE tbl_name = 'todos' ORDER BY name").pluck().all();
    old.close();
    const db = openDatabase(file);
    try {
      expect(db.prepare("SELECT rowid, * FROM todos WHERE id = 't'").get()).toEqual({ ...fullRow, source: "me", thumb: null, origin: null });
      expect(getTodo(db, "other").source).toBe("hq");
      expect(getSettings(db)["owner.name"]).toBe("Example Owner");
      expect(db.prepare("SELECT todo FROM links").pluck().get()).toBe("t");
      expect(db.prepare("SELECT source FROM linked_todos WHERE id = 't'").pluck().get()).toBe("me");
      expect(db.prepare("SELECT name FROM sqlite_schema WHERE tbl_name = 'todos' ORDER BY name").pluck().all()).toEqual(schemaObjects);
      expect(db.pragma("foreign_key_check")).toEqual([]);
      expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
      expect(db.prepare("SELECT * FROM audit").all()).toEqual([]);
      expect(undoActivity(db, new MemoryVault(path.join(dir, "vault"), dir), "activity")).toMatchObject({ actor: "me", can_undo: false });
      expect(getTodo(db, "undo")).toMatchObject({ title: "Original", source: "me" });
      expect(db.prepare("SELECT title FROM audit").pluck().all()).toEqual(["Original"]);
      db.exec("INSERT INTO todos (id,title,created_at,updated_at) VALUES ('new','New','a','a')");
      expect(getTodo(db, "new").source).toBe("me");
      expect(() => db.exec("UPDATE todos SET source = 'musa' WHERE id = 'new'")).toThrow(/CHECK constraint/);
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
