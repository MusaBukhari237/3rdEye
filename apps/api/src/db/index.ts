import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { DEFAULT_SETTINGS } from "./defaults.js";
import { MIGRATIONS } from "./migrations.js";

export type Db = Database.Database;

export function openDatabase(file: string): Db {
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  db.pragma("foreign_keys = ON");
  try {
    migrate(db);
    seedSettings(db);
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}

/** Apply every migration newer than the database's `user_version`, each in its own transaction. */
export function migrate(db: Db): void {
  while (true) {
    const current = db.pragma("user_version", { simple: true }) as number;
    if (current === MIGRATIONS.length) return;
    if (current > MIGRATIONS.length) {
      throw new Error(`Database is at version ${current}, newer than this build (${MIGRATIONS.length})`);
    }
    const migration = MIGRATIONS[current]!;
    const rebuild = typeof migration !== "string";
    const foreignKeys = db.pragma("foreign_keys", { simple: true });
    const legacyAlterTable = db.pragma("legacy_alter_table", { simple: true });
    if (rebuild) {
      db.pragma("foreign_keys = OFF");
      db.pragma("legacy_alter_table = ON");
    }
    try {
      db.transaction(() => {
        if (db.pragma("user_version", { simple: true }) !== current) return;
        if (typeof migration === "string") db.exec(migration);
        else {
          migration(db);
          if (db.prepare("PRAGMA foreign_key_check").get()) throw new Error("Database migration would leave broken references");
        }
        db.pragma(`user_version = ${current + 1}`);
      }).immediate();
    } finally {
      if (rebuild) {
        db.pragma(`legacy_alter_table = ${legacyAlterTable}`);
        db.pragma(`foreign_keys = ${foreignKeys}`);
      }
    }
  }
}

/** Insert defaults for missing keys only, so the user's choices survive restarts and new keys appear. */
export function seedSettings(db: Db): void {
  const insert = db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)");
  db.transaction(() => {
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) insert.run(key, JSON.stringify(value));
  })();
}
