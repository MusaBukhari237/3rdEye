/** The owner's data as a whole: take it with you, or start over. */
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { ChatPart, FileRef } from "@thirdeye/contract/chat";
import { Hono } from "hono";
import { z } from "zod";
import type { Config } from "../config.js";
import type { AppContext, Module } from "../context.js";
import { zip, type ZipEntry } from "../core/zip.js";
import { type Db, seedSettings } from "../db/index.js";
import { readBody } from "../http/util.js";
import { getSettings, getTimeZone } from "../repo/settings.js";
import { listTodos } from "../repo/todos.js";

const MARK = "start-over.json";
/** Emptied when starting over. AI accounts and connected apps stay. */
const TABLES = [
  "todos", "captures", "library_items", "chat_links", "chat_messages", "chats", "chat_groups", "activity", "heartbeat_steps", "heartbeat_findings",
  "heartbeat_runs", "signals", "tool_data", "tools", "import_runs", "files",
];
const KEEP_SETTINGS = /^(timezone|language|owner\.name|models\.|page\.models|notices|shortcuts)/;
/** Folders of the data directory that hold what is cleared. */
const FOLDERS = ["files", "tools", "tools-made", "tools-incoming", "tool-data", "vault-history"];
/** Settings of other programs that share the memory folder, such as Obsidian and Syncthing. */
const FOREIGN = /^\.(obsidian|stfolder|stignore|stversions|git)/;

const safe = (name: string) => name.replace(/[\u0000-\u001f<>:"/\\|?*]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Untitled";

function* vaultFiles(root: string, folder = ""): Generator<string> {
  for (const entry of readdirSync(path.join(root, folder), { withFileTypes: true })) {
    if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
    const name = folder ? `${folder}/${entry.name}` : entry.name;
    if (entry.isDirectory()) yield* vaultFiles(root, name);
    else if (entry.isFile()) yield name;
  }
}

function* everything(ctx: AppContext): Generator<ZipEntry> {
  const { db, config } = ctx;
  const zone = getTimeZone(db);
  const when = (at: string | null) => (at ? new Date(at).toLocaleString("en-GB", { timeZone: zone, dateStyle: "medium", timeStyle: "short" }) : "");
  const json = (name: string, value: unknown): ZipEntry => ({ name: `data/${name}.json`, data: () => JSON.stringify(value, null, 2) });

  yield {
    name: "READ ME.md",
    data: () => `# Your 3rdEye, ${when(new Date().toISOString())}

- **To-dos.md**: every to-do, open and done
- **Memory**: your notes, as they are
- **Chats**: one file for each chat
- **Captures.md**: what you dropped in
- **Files**: pictures, recordings and documents
- **data**: the same once more, for programs

Passwords, keys and sign-ins are not in here.
`,
  };
  const todos = listTodos(db, { status: "all" });
  const line = (todo: (typeof todos)[number]) =>
    [`- [${todo.status === "done" ? "x" : " "}] **${todo.title}**`, todo.due_at && `due ${todo.due_at}`, todo.project].filter(Boolean).join(", ") + (todo.description ? `\n  ${todo.description.replace(/\n/g, "\n  ")}` : "");
  yield {
    name: "To-dos.md",
    data: () => `# To-dos\n\n${todos.filter((todo) => todo.status !== "done").map(line).join("\n")}\n\n## Done\n\n${todos.filter((todo) => todo.status === "done").map(line).join("\n")}\n`,
  };
  yield json("todos", todos);

  const vault = config.vaultDir;
  if (existsSync(vault)) for (const name of vaultFiles(vault)) yield { name: `Memory/${name}`, data: () => readFileSync(path.join(vault, name)), at: statSync(path.join(vault, name)).mtime };

  const chats = db.prepare("SELECT * FROM chats ORDER BY created").all() as { id: string; title: string; created: string; model: string }[];
  for (const chat of chats) {
    const messages = db.prepare("SELECT role, at, model, parts FROM chat_messages WHERE chat_id = ? ORDER BY seq").all(chat.id) as { role: string; at: string; model: string; parts: string }[];
    if (!messages.length) continue;
    const words = (parts: ChatPart[]) => parts.map((part) => (part.type === "text" ? part.text : part.type === "file" ? `[${part.file.name}]` : "")).filter(Boolean).join("\n\n");
    yield {
      name: `Chats/${chat.created.slice(0, 10)} ${safe(chat.title)}.md`,
      at: new Date(chat.created),
      data: () => `# ${chat.title || "Chat"}\n\n${messages.map((message) => `**${message.role === "user" ? "You" : "3rdEye"}**, ${when(message.at)}\n\n${words(JSON.parse(message.parts) as ChatPart[])}`).join("\n\n---\n\n")}\n`,
    };
  }
  const captures = (db.prepare("SELECT * FROM captures ORDER BY created_at").all() as { title: string; content: string; transcript: string; note: string; status: string; created_at: string; files: string }[]);
  yield {
    name: "Captures.md",
    data: () => `# Captures\n\n${captures.map((item) => [`## ${item.title || when(item.created_at)}`, when(item.created_at), item.content, item.transcript && `> ${item.transcript.replace(/\n/g, "\n> ")}`, item.note, (JSON.parse(item.files) as FileRef[]).map((file) => `[${file.name}]`).join(" ")].filter(Boolean).join("\n\n")).join("\n\n")}\n`,
  };
  yield json("captures", captures.map((item) => ({ ...item, files: JSON.parse(item.files) as unknown })));
  yield json("heartbeat", db.prepare("SELECT * FROM heartbeat_runs ORDER BY started_at").all());
  yield json("settings", getSettings(db));
  yield json("tools", db.prepare("SELECT id, source, repo, ref, enabled, settings, installed_at FROM tools").all());

  const files = db.prepare("SELECT id, name, mime, created_at FROM files").all() as { id: string; name: string; mime: string; created_at: string }[];
  for (const file of files) {
    let data: Buffer;
    try {
      data = ctx.files.read(file.id);
    } catch {
      continue; // gone from the disk
    }
    const name = safe(file.name || file.id);
    yield { name: `Files/${/\.\w{2,5}$/.test(name) ? name : `${name}.${file.mime.split("/")[1]?.replace(/[^a-z0-9].*$/, "") || "bin"}`}`, data: () => data, ...(file.created_at ? { at: new Date(file.created_at) } : {}) };
  }
}

/** Moves within a disk, and copies between disks. */
function move(from: string, to: string) {
  if (!existsSync(from)) return;
  mkdirSync(path.dirname(to), { recursive: true });
  try {
    renameSync(from, to);
  } catch {
    cpSync(from, to, { recursive: true });
    rmSync(from, { recursive: true, force: true });
  }
}

/**
 * Starting over happens between two runs, when nothing uses the data. Nothing is deleted:
 * what is cleared moves to DATA_DIR/backups/<when>, with a copy of the whole database.
 */
export function startOverIfAsked(config: Config, db: Db): void {
  const mark = path.join(config.dataDir, MARK);
  if (!existsSync(mark)) return;
  const { at } = JSON.parse(readFileSync(mark, "utf8")) as { at: string };
  const backup = path.join(config.dataDir, "backups", at.slice(0, 19).replace(/[T:]/g, "-"));
  mkdirSync(backup, { recursive: true });
  const copy = path.join(backup, "home.db");
  if (!existsSync(copy)) db.prepare("VACUUM INTO ?").run(copy);
  for (const folder of FOLDERS) move(path.join(config.dataDir, folder), path.join(backup, folder));
  if (existsSync(config.vaultDir) && lstatSync(config.vaultDir).isDirectory()) {
    for (const name of readdirSync(config.vaultDir)) if (!FOREIGN.test(name)) move(path.join(config.vaultDir, name), path.join(backup, "Memory", name));
  }
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[]);
  db.transaction(() => {
    for (const table of TABLES) if (tables.has(table)) db.exec(`DELETE FROM ${table}`);
    for (const key of db.prepare("SELECT key FROM settings").pluck().all() as string[]) if (!KEEP_SETTINGS.test(key)) db.prepare("DELETE FROM settings WHERE key = ?").run(key);
  })();
  seedSettings(db);
  rmSync(mark);
}

export function createYoursModule(ctx: AppContext): Module {
  const routes = new Hono();
  routes.get("/export", () => {
    const parts = zip(everything(ctx));
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { value, done } = await parts.next();
          if (done) controller.close();
          else controller.enqueue(value);
        } catch (error) {
          ctx.logger.error("The export stopped", error);
          controller.error(error);
        }
      },
      cancel: () => void parts.return(undefined),
    });
    const day = new Date().toLocaleDateString("en-CA", { timeZone: getTimeZone(ctx.db) });
    return new Response(body, { headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="3rdEye ${day}.zip"`, "Cache-Control": "no-store" } });
  });
  routes.post("/reset", async (c) => {
    await readBody(c, z.object({ confirm: z.literal("start over") }));
    if (!ctx.restart) return c.json({ error: "Restart 3rdEye by hand, then try again." }, 503);
    writeFileSync(path.join(ctx.config.dataDir, MARK), JSON.stringify({ at: new Date().toISOString() }));
    // The answer goes out first.
    setTimeout(ctx.restart, 250);
    return c.json({ ok: true });
  });
  return { routes };
}
