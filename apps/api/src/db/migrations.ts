import type { Db } from "./index.js";

/** Append-only. Never edit a shipped migration; add a new one. Index 0 is version 1. */
export const MIGRATIONS = [
  `
  CREATE TABLE todos (
    id          TEXT PRIMARY KEY,
    title       TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    project     TEXT NOT NULL DEFAULT '',
    status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done')),
    priority    INTEGER NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 3),
    due_at      TEXT NULL,
    remind_at   TEXT NULL,
    reminded_at TEXT NULL,
    source      TEXT NOT NULL DEFAULT 'musa' CHECK (source IN ('musa','brain','library','hq','job')),
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    done_at     TEXT NULL
  );
  CREATE INDEX todos_status_due ON todos (status, due_at);
  CREATE INDEX todos_reminders ON todos (remind_at) WHERE remind_at IS NOT NULL;

  CREATE TABLE captures (
    id           TEXT PRIMARY KEY,
    kind         TEXT NOT NULL CHECK (kind IN ('text','link')),
    content      TEXT NOT NULL,
    status       TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','processed','dismissed')),
    note         TEXT NOT NULL DEFAULT '',
    created_at   TEXT NOT NULL,
    processed_at TEXT NULL
  );
  CREATE INDEX captures_status ON captures (status, created_at);

  CREATE TABLE library_items (
    id         TEXT PRIMARY KEY,
    url        TEXT NOT NULL,
    title      TEXT NOT NULL DEFAULT '',
    status     TEXT NOT NULL DEFAULT 'queued'
               CHECK (status IN ('queued','downloading','analyzing','filing','done','failed')),
    platform   TEXT NOT NULL CHECK (platform IN ('youtube','instagram','tiktok','web','pdf','other')),
    department TEXT NOT NULL DEFAULT '',
    category   TEXT NOT NULL DEFAULT '',
    topic      TEXT NOT NULL DEFAULT '',
    summary    TEXT NOT NULL DEFAULT '',
    note_path  TEXT NOT NULL DEFAULT '',
    error      TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    -- internal: how many times processing started, to stop an item that keeps crashing the worker
    attempts   INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX library_status ON library_items (status, created_at);
  CREATE INDEX library_url ON library_items (url);

  CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE push_subscriptions (
    id         TEXT PRIMARY KEY,
    endpoint   TEXT NOT NULL UNIQUE,
    p256dh     TEXT NOT NULL,
    auth       TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE chat_sessions (
    session_id TEXT PRIMARY KEY,
    agent      TEXT NOT NULL CHECK (agent IN ('hq','brain','library')),
    created_at TEXT NOT NULL
  );
  `,
  `
  ALTER TABLE todos ADD COLUMN gist TEXT NOT NULL DEFAULT '';
  ALTER TABLE todos ADD COLUMN stage TEXT NOT NULL DEFAULT 'todo' CHECK (stage IN ('todo','doing','waiting'));
  ALTER TABLE todos ADD COLUMN cover TEXT NOT NULL DEFAULT '';
  ALTER TABLE todos ADD COLUMN link_cover TEXT NOT NULL DEFAULT '';
  ALTER TABLE todos ADD COLUMN steps TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE todos ADD COLUMN repeat TEXT;
  ALTER TABLE todos ADD COLUMN series_id TEXT;
  ALTER TABLE todos ADD COLUMN repeat_parent TEXT;
  ALTER TABLE todos ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX todos_series ON todos (series_id);
  CREATE UNIQUE INDEX todos_repeat_parent ON todos (repeat_parent) WHERE repeat_parent IS NOT NULL;

  CREATE TABLE files (id TEXT PRIMARY KEY, mime TEXT NOT NULL, data BLOB NOT NULL);

  CREATE TABLE activity (
    id TEXT PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL, kind TEXT NOT NULL,
    action TEXT NOT NULL, title TEXT NOT NULL, ref TEXT NOT NULL, undone_at TEXT,
    session_id TEXT, changes TEXT NOT NULL
  );
  CREATE INDEX activity_order ON activity (at DESC, id DESC);

  CREATE TABLE heartbeat_runs (
    id TEXT PRIMARY KEY, started_at TEXT NOT NULL, finished_at TEXT,
    status TEXT NOT NULL CHECK (status IN ('running','done','failed')),
    trigger TEXT NOT NULL CHECK (trigger IN ('schedule','manual')),
    scheduled_for TEXT UNIQUE, summary TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT ''
  );
  CREATE UNIQUE INDEX heartbeat_running ON heartbeat_runs (status) WHERE status = 'running';

  CREATE TABLE heartbeat_findings (
    id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES heartbeat_runs(id),
    source TEXT NOT NULL, title TEXT NOT NULL, detail TEXT NOT NULL,
    url TEXT NOT NULL DEFAULT '', todo_id TEXT, state TEXT NOT NULL DEFAULT 'new'
  );
  CREATE INDEX heartbeat_findings_run ON heartbeat_findings (run_id, id);

  CREATE TABLE signals (
    source TEXT NOT NULL, key TEXT NOT NULL, title TEXT NOT NULL, detail TEXT NOT NULL,
    url TEXT NOT NULL DEFAULT '', at TEXT NOT NULL, PRIMARY KEY (source, key)
  );
  CREATE INDEX signals_recent ON signals (source, at DESC);
  `,
  migrateOwnerIdentity,
  `
  CREATE TABLE mail_accounts (
    id TEXT PRIMARY KEY, label TEXT NOT NULL, email TEXT NOT NULL, host TEXT NOT NULL, port INTEGER NOT NULL,
    username TEXT NOT NULL, credential TEXT NOT NULL, status TEXT NOT NULL, error TEXT NOT NULL DEFAULT '',
    last_checked TEXT, UNIQUE (email, host, port, username)
  );
  `,
  `
  CREATE TABLE builtin_providers (id TEXT PRIMARY KEY, base_url TEXT, credential TEXT);
  CREATE TABLE builtin_sessions (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, permission TEXT, created INTEGER NOT NULL, updated INTEGER NOT NULL
  );
  CREATE TABLE builtin_messages (
    seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, session_id TEXT NOT NULL REFERENCES builtin_sessions(id) ON DELETE CASCADE,
    info TEXT NOT NULL, parts TEXT NOT NULL, wire TEXT NOT NULL
  );
  CREATE INDEX builtin_messages_session ON builtin_messages (session_id, seq);
  `,
  migrateV3,
  `CREATE TABLE app_links (id TEXT PRIMARY KEY, link TEXT NOT NULL, secret TEXT NOT NULL, disabled TEXT NOT NULL DEFAULT '[]');`,
] as const;

/** Version 6: agents, one chat store, captures with files, heartbeat steps, thumbnails, tools, import. */
function migrateV3(db: Db): void {
  db.exec(`
  ALTER TABLE todos ADD COLUMN thumb TEXT;
  ALTER TABLE todos ADD COLUMN origin TEXT;

  -- Bytes live in DATA_DIR/files/<id>. "data" only holds pictures saved before version 3.
  CREATE TABLE files_v3 (
    id TEXT PRIMARY KEY, mime TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', size INTEGER NOT NULL DEFAULT 0,
    data BLOB, created_at TEXT NOT NULL DEFAULT ''
  );
  INSERT INTO files_v3 (id, mime, size, data) SELECT id, mime, length(data), data FROM files;
  DROP TABLE files;
  ALTER TABLE files_v3 RENAME TO files;

  CREATE TABLE captures_v3 (
    id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', content TEXT NOT NULL DEFAULT '', files TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','working','done','waiting','failed','dismissed')),
    note TEXT NOT NULL DEFAULT '', transcript TEXT NOT NULL DEFAULT '', links TEXT NOT NULL DEFAULT '[]',
    session_id TEXT, origin TEXT NOT NULL DEFAULT 'app', attempts INTEGER NOT NULL DEFAULT 0, retry_at TEXT,
    created_at TEXT NOT NULL, processed_at TEXT
  );
  INSERT INTO captures_v3 (id, content, status, note, created_at, processed_at)
    SELECT id, content, CASE status WHEN 'processed' THEN 'done' WHEN 'dismissed' THEN 'dismissed'
      ELSE CASE WHEN note <> '' THEN 'failed' ELSE 'new' END END, note, created_at, processed_at FROM captures;
  DROP TABLE captures;
  ALTER TABLE captures_v3 RENAME TO captures;
  CREATE INDEX captures_status ON captures (status, created_at);

  CREATE TABLE connections (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, label TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 1,
    -- "" = the owner's normal login
    home TEXT NOT NULL DEFAULT '', base_url TEXT NOT NULL DEFAULT '', credential TEXT, created_at TEXT NOT NULL
  );

  CREATE TABLE chat_groups (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, folder TEXT NOT NULL DEFAULT '', tint TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE chats (
    id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', group_id TEXT REFERENCES chat_groups(id) ON DELETE SET NULL,
    pinned INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0, unread INTEGER NOT NULL DEFAULT 0,
    model TEXT NOT NULL DEFAULT '', effort TEXT NOT NULL DEFAULT '',
    access TEXT NOT NULL DEFAULT 'ask' CHECK (access IN ('ask','edits','full')),
    origin TEXT NOT NULL DEFAULT 'chat', preview TEXT NOT NULL DEFAULT '', created TEXT NOT NULL, updated TEXT NOT NULL
  );
  CREATE INDEX chats_recent ON chats (archived, updated DESC);
  CREATE TABLE chat_messages (
    seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user','assistant')), at TEXT NOT NULL, model TEXT NOT NULL DEFAULT '',
    parts TEXT NOT NULL DEFAULT '[]', error TEXT NOT NULL DEFAULT '', wire TEXT NOT NULL DEFAULT '[]'
  );
  CREATE INDEX chat_messages_chat ON chat_messages (chat_id, seq);
  -- The program's own session for a chat, so it can be resumed. seen = last message it knows.
  CREATE TABLE chat_links (
    chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE, connection_id TEXT NOT NULL,
    external_id TEXT NOT NULL, seen INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (chat_id, connection_id)
  );

  ALTER TABLE heartbeat_runs ADD COLUMN stopped INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE heartbeat_runs ADD COLUMN model TEXT NOT NULL DEFAULT '';
  ALTER TABLE heartbeat_runs ADD COLUMN parts TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE heartbeat_findings ADD COLUMN thumb TEXT;
  CREATE TABLE heartbeat_steps (
    seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, run_id TEXT NOT NULL REFERENCES heartbeat_runs(id) ON DELETE CASCADE,
    part TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', at TEXT NOT NULL,
    activity_id TEXT
  );
  CREATE INDEX heartbeat_steps_run ON heartbeat_steps (run_id, seq);

  CREATE TABLE tools (
    id TEXT PRIMARY KEY, manifest TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
    source TEXT NOT NULL CHECK (source IN ('builtin','store','repo','folder','made')), repo TEXT NOT NULL DEFAULT '',
    ref TEXT NOT NULL DEFAULT '', path TEXT NOT NULL, needs_setup INTEGER NOT NULL DEFAULT 0,
    problem TEXT NOT NULL DEFAULT '', badge INTEGER NOT NULL DEFAULT 0, status_line TEXT NOT NULL DEFAULT '',
    settings TEXT NOT NULL DEFAULT '{}', installed_at TEXT NOT NULL
  );
  CREATE TABLE tool_data (
    tool_id TEXT NOT NULL REFERENCES tools(id) ON DELETE CASCADE, key TEXT NOT NULL, value TEXT NOT NULL,
    secret INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tool_id, secret, key)
  );

  CREATE TABLE import_runs (
    id TEXT PRIMARY KEY, status TEXT NOT NULL, state TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT
  );
  `);

  // Heartbeat times become slots where everything runs.
  const times = db.prepare("SELECT value FROM settings WHERE key = 'heartbeat.times'").pluck().get() as string | undefined;
  if (times) {
    const slots = (JSON.parse(times) as string[]).map((time) => ({ time, off: [] }));
    db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('heartbeat.slots', ?)").run(JSON.stringify(slots));
  }
  // Model choices named OpenCode providers. Connections have new ids, so start from automatic.
  db.prepare("DELETE FROM settings WHERE key LIKE 'models.%' OR key IN ('media.route','heartbeat.times','heartbeat.sources')").run();
  // Someone who already uses the app has been through the first run.
  const used = db.prepare("SELECT (SELECT count(*) FROM todos) + (SELECT count(*) FROM captures)").pluck().get() as number;
  if (used > 0) db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('onboarding', ?)").run(JSON.stringify({ done: true, step: "welcome" }));
}


/** Rebuild the original table with its original columns and schema objects. */
function migrateOwnerIdentity(db: Db): void {
  const { sql } = db.prepare("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'todos'").get() as { sql: string };
  const create = sql.replace(
    "DEFAULT 'musa' CHECK (source IN ('musa',",
    "DEFAULT 'me' CHECK (source IN ('me',",
  );
  if (create === sql) throw new Error("Unexpected to-do source constraint");
  const objects = db.prepare("SELECT sql FROM sqlite_schema WHERE tbl_name = 'todos' AND type IN ('index','trigger') AND sql IS NOT NULL")
    .all() as { sql: string }[];
  const columns = (db.pragma("table_xinfo(todos)") as { name: string; hidden: number }[])
    .filter(({ hidden }) => !hidden).map(({ name }) => '"' + name.replaceAll('"', '""') + '"');
  const values = columns.map((name) => name === '"source"' ? "CASE source WHEN 'musa' THEN 'me' ELSE source END" : name);
  db.exec(create.replace(/^CREATE TABLE "?todos"?\s*\(/i, "CREATE TABLE todos_owner_v3 ("));
  db.exec(`INSERT INTO todos_owner_v3 (rowid, ${columns.join(",")}) SELECT rowid, ${values.join(",")} FROM todos`);
  db.exec("DROP TABLE todos; ALTER TABLE todos_owner_v3 RENAME TO todos;");
  for (const object of objects) db.exec(object.sql);

  db.exec("UPDATE activity SET actor = 'me' WHERE actor = 'musa'");
  // Undo compares stored row snapshots and may also restore them, so convert their source too.
  const update = db.prepare("UPDATE activity SET changes = ? WHERE id = ?");
  const entries = db.prepare("SELECT id, changes FROM activity WHERE kind = 'todo' AND instr(changes, 'musa') > 0").all() as {
    id: string; changes: string;
  }[];
  for (const entry of entries) {
    const changes = JSON.parse(entry.changes) as Record<string, Record<string, { source?: string } | null>>;
    let changed = false;
    for (const snapshot of [...Object.values(changes.before ?? {}), ...Object.values(changes.after ?? {})]) {
      if (snapshot?.source !== "musa") continue;
      snapshot.source = "me";
      changed = true;
    }
    if (changed) update.run(JSON.stringify(changes), entry.id);
  }
}
