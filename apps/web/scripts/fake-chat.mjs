// node apps/web/scripts/fake-chat.mjs --web
// Or point API_URL at http://127.0.0.1:4441. Use dev to sign into the bundled web server.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import { hashSync } from "bcryptjs";

const args = process.argv.slice(2);
const webPort = Number(args[args.indexOf("--port") + 1]) || 4440;
const endpoint = "http://127.0.0.1:" + (webPort + 1);
const clients = new Set();
const files = new Map();
const chats = new Map();
const groups = new Map();
const attempt = new Set();
let features = { chat: true, voice: !args.includes("--no-voice"), vision: true, video: false, image: false };
const now = () => new Date().toISOString();
const id = () => randomUUID();
const part = (type, fields) => ({ type, id: id(), ...fields });
const message = (role, parts = [], model = "") => ({ id: id(), role, parts, model, at: now(), error: "" });
const emit = (event) => {
  for (const client of clients) client.write("data: " + JSON.stringify(event) + "\n\n");
};
const live = (event) => emit({ type: "chat", event });
const announce = ({ session }) => live({ type: "session", session });
const group = (name, tint, order) => {
  const row = { id: id(), name, tint, folder: "", order };
  groups.set(row.id, row);
  return row;
};
function create(values = {}) {
  const session = {
    id: id(), title: "", group_id: null, pinned: false, archived: false, model: "", effort: "", access: "ask", origin: "chat",
    running: false, unread: false, waiting: false, preview: "", created: now(), updated: now(), ...values,
  };
  const chat = { session, messages: [], queue: [], wait: null, current: null };
  chats.set(session.id, chat);
  return chat;
}
const code = "## A quiet week\n\n| Item | Status |\n| --- | --- |\n| Seed inventory | Ready |\n| Reading plan | In progress |\n\n" +
  "\x60\x60\x60typescript\nconst next = items.filter(item => item.ready);\nconsole.log(next.length);\n\x60\x60\x60";
const shelf = group("House and garden", "#23826d", 0);
group("Ideas", "#755ad2", 1);
const examples = [
  ["Plan the seed inventory", { group_id: shelf.id, unread: true }, code],
  ["What needs my attention?", { pinned: true }, "Two fictional to-dos are due today."],
  ["An earlier reading list", { archived: true }, "Find the book about night trains."],
];
for (const [title, values, reply] of examples) {
  const chat = create({ title, ...values });
  chat.messages.push(message("user", [part("text", { text: title })]), message("assistant", [part("text", { text: reply })], "codex/sol"));
}
const waiting = create({ title: "Organise the field notes" });
const request = part("permission", {
  title: "Move a file to the Archive folder?",
  detail: "The current note will be moved to Archive/Field notes.md.",
  options: [{ id: "allow", label: "Allow once", kind: "allow_once" }, { id: "reject", label: "Don’t allow", kind: "reject_once" }],
  answer: null,
});
const pending = message("assistant", [request], "codex/sol");
waiting.messages.push(message("user", [part("text", { text: "Organise the field notes" })]), pending);
Object.assign(waiting.session, { running: true, waiting: true });
waiting.current = { answer: pending, timers: new Set() };
waiting.wait = { request, continue: (option) => finish(waiting, option === "allow" ? "The note is ready to move." : "I left the note where it was.") };

const role = (model = "codex/sol") => ({ choice: "", effort: "", model, why: "Best one connected" });
const caps = { acts: true, image: true, audio: false, video: false, draws: false };
const models = [
  { id: "codex/sol", name: "Codex Sol", connection_id: "codex", kind: "codex", blurb: "Quick and capable", efforts: ["low", "medium", "high", "xhigh"], default_effort: "medium", caps, free: false, starred: true },
  { id: "codex/luna", name: "Codex Luna", connection_id: "codex", kind: "codex", blurb: "For short questions", efforts: ["low", "medium", "high"], default_effort: "low", caps, free: false, starred: false },
  { id: "claude/opus", name: "Claude Opus", connection_id: "claude", kind: "claude", blurb: "For careful work", efforts: ["low", "medium", "high"], default_effort: "high", caps, free: false, starred: true },
];
const types = [["codex", "Codex"], ["claude", "Claude"], ["gemini", "Gemini"]].map(([kind, name]) => ({
  kind, name, maker: name, style: kind === "gemini" ? "key" : "cli", blurb: "Connect " + name + " to use its models.",
  installed: kind !== "gemini", version: "", recommended: true, multiple: false, url: "",
}));
const connections = types.slice(0, 2).map(({ kind, name }) => ({
  kind, id: kind, label: name, enabled: true, status: "ready", account: "", detail: "", base_url: "", models: models.filter((model) => model.kind === kind).length,
}));
const roles = { chat: role(), work: role(), quick: role("codex/luna"), vision: role(), voice: role("gemini/transcribe"), video: role(null), image: role(null), fallback: role("claude/opus") };

const seedTodo = (name) => ({
  id: id(), title: name, gist: "", description: "", project: "", status: "open", stage: "todo", cover: "", thumb: null, origin: null,
  steps: [], repeat: null, series_id: null, priority: 0, due_at: now(), remind_at: null, reminded_at: null, source: "me", created_at: now(), updated_at: now(), done_at: null,
});
const todos = [seedTodo("Water the seedlings"), seedTodo("Review the reading plan")];
const activity = {
  id: id(), at: now(), actor: "chat", kind: "todo", action: "update", title: "Updated the reading plan", ref: todos[1].id, can_undo: true, undone_at: null,
};
const heartbeat = { id: id(), status: "done", trigger: "manual", started_at: now(), finished_at: now(), summary: "One reading plan needs an update.", error: "", findings: [] };
const settings = {
  timezone: "UTC", "owner.name": "Rowan", "nav.order": ["today", "todos", "memory", "chat", "capture"],
  "heartbeat.enabled": false, "heartbeat.slots": [], onboarding: { step: "done", done: true }, "auto.captures": false,
  "auto.heartbeat": false, "auto.thumbs": false, shortcuts: {}, notices: { kinds: {}, app: true },
};

function upsert(chat, reply, next) {
  const at = reply.parts.findIndex(({ id }) => id === next.id);
  if (at < 0) reply.parts.push(next);
  else reply.parts[at] = next;
  live({ type: "part", session_id: chat.session.id, message_id: reply.id, part: next });
}

function delay(chat, milliseconds, callback) {
  const current = chat.current;
  const timer = setTimeout(() => {
    current.timers.delete(timer);
    if (current === chat.current) callback();
  }, milliseconds);
  current.timers.add(timer);
}

function finish(chat, text, error = "") {
  const { answer, timers } = chat.current;
  for (const timer of timers) clearTimeout(timer);
  if (text) upsert(chat, answer, part("text", { text }));
  answer.error = error;
  chat.current = null;
  chat.wait = null;
  Object.assign(chat.session, { waiting: false, running: false, unread: true, preview: text || chat.session.preview, updated: now() });
  live({ type: "done", session_id: chat.session.id, message_id: answer.id, error });
  announce(chat);
  if (chat.queue.length) setTimeout(() => drain(chat), 80);
}

function stream(chat, reply, content) {
  const chunks = content.match(/.{1,13}|\n/gs) ?? [];
  const output = part("text", { text: "" });
  upsert(chat, reply, output);
  function next(index) {
    if (index === chunks.length) return finish(chat, "");
    const text = chunks[index];
    output.text += text;
    live({ type: "delta", session_id: chat.session.id, message_id: reply.id, part_id: output.id, text });
    delay(chat, 27, () => next(index + 1));
  }
  next(0);
}

function drain(chat) {
  if (chat.current || !chat.queue.length || !chats.has(chat.session.id)) return;
  const { input, files: attached } = chat.queue.shift();
  const answer = message("assistant", [], input.model || roles.chat.model);
  chat.messages.push(answer);
  chat.current = { answer, timers: new Set() };
  chat.session.running = true;
  announce(chat);
  live({ type: "message", session_id: chat.session.id, message: answer });
  const command = input.text.toLowerCase();
  if (command.includes("fail") && !attempt.has(input.text)) {
    attempt.add(input.text);
    delay(chat, 250, () => finish(chat, "", "The model didn’t answer. Try again or choose another model."));
    return;
  }
  if (command.includes("permission")) {
    const prompt = { ...request, id: id(), answer: null };
    delay(chat, 200, () => {
      upsert(chat, answer, prompt);
      chat.session.waiting = true;
      announce(chat);
      chat.wait = { request: prompt, continue: (option) => finish(chat, option === "allow" ? "Permission received." : "I left the file alone.") };
    });
    return;
  }
  if (command.includes("demo") || command.includes("slow")) {
    const task = part("tool", { title: "Read the field notes", kind: "read", status: "running", input: "Garden/Field notes.md", output: "", diffs: [] });
    const plan = part("plan", { steps: [{ text: "Read the notes", status: "doing" }, { text: "Refresh the reading plan", status: "todo" }] });
    upsert(chat, answer, part("thinking", { text: "I’ll check the notes and the current reading plan." }));
    upsert(chat, answer, plan);
    upsert(chat, answer, task);
    delay(chat, command.includes("slow") ? 2400 : 350, () => {
      upsert(chat, answer, { ...task, status: "done", output: "Two points need follow-up.", diffs: [{ path: "Reading.md", before: "Draft", after: "Ready" }] });
      upsert(chat, answer, { ...plan, steps: plan.steps.map((step) => ({ ...step, status: "done" })) });
      upsert(chat, answer, part("change", { activity: { ...activity, undone_at: null } }));
      stream(chat, answer, code);
    });
    return;
  }
  for (const file of attached) upsert(chat, answer, part("file", { file }));
  const where = input.context ? "\n\nYou’re looking at **" + (input.context.label || input.context.page) + "**, with " + (input.context.visible?.length ?? 0) + " visible items." : "";
  delay(chat, 180, () => stream(chat, answer, "I have your message." + where));
}

const json = (res, value, status = 200) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(value));
};
const read = async (req) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
};
const server = createServer(async (req, res) => {
  const url = new URL(req.url, endpoint);
  const path = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const method = req.method;
  try {
    if (method === "GET" && path[0] === "events") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform" });
      res.write(": connected\n\n");
      clients.add(res);
      const timer = setInterval(() => res.write(": ping\n\n"), 5000);
      res.on("close", () => { clearInterval(timer); clients.delete(res); });
      return;
    }
    if (path[0] === "chat") {
      if (method === "GET" && path.length === 1) {
        const archive = url.searchParams.get("archived") === "true";
        const origin = url.searchParams.get("origin");
        const sessions = [...chats.values()].map(({ session }) => session).filter((item) => item.archived === archive && (!origin || origin === item.origin));
        return json(res, { sessions: sessions.sort((a, b) => b.updated.localeCompare(a.updated)), groups: [...groups.values()] });
      }
      if (path[1] === "search" && method === "GET") {
        const q = (url.searchParams.get("q") ?? "").toLowerCase().trim();
        const hits = [...chats.values()].flatMap(({ session, messages }) => messages.flatMap((entry) => {
          const text = entry.parts.flatMap((item) => item.type === "text" ? [item.text] : []).join(" ");
          return q && (text.toLowerCase().includes(q) || session.title.toLowerCase().includes(q))
            ? [{ session_id: session.id, title: session.title, message_id: entry.id, excerpt: text.slice(0, 160), at: entry.at }] : [];
        }));
        return json(res, hits);
      }
      if (path[1] === "groups") {
        if (method === "POST") {
          const input = await read(req);
          const row = group(input.name, input.tint, Math.max(-1, ...[...groups.values()].map(({ order }) => order)) + 1);
          return json(res, Object.assign(row, input), 201);
        }
        const row = groups.get(path[2]);
        if (!row) return json(res, { error: "Group not found." }, 404);
        if (method === "PATCH") return json(res, Object.assign(row, await read(req)));
        if (method === "DELETE") {
          groups.delete(row.id);
          for (const chat of chats.values()) if (chat.session.group_id === row.id) {
            chat.session.group_id = null;
            announce(chat);
          }
          return json(res, { ok: true });
        }
      }
      if (path[1] === "sessions") {
        if (method === "POST" && path.length === 2) {
          const chat = create(await read(req));
          announce(chat);
          return json(res, chat.session, 201);
        }
        const chat = chats.get(path[2]);
        if (!chat) return json(res, { error: "Chat not found." }, 404);
        if (method === "GET") return json(res, { session: chat.session, messages: chat.messages });
        if (method === "PATCH") {
          Object.assign(chat.session, await read(req));
          announce(chat);
          return json(res, chat.session);
        }
        if (method === "DELETE") {
          chat.queue.length = 0;
          if (chat.current) finish(chat, "", "Stopped.");
          chats.delete(chat.session.id);
          live({ type: "gone", session_id: chat.session.id });
          return json(res, { ok: true });
        }
        if (method === "POST" && path[3] === "messages") {
          const input = await read(req);
          const attached = (input.files ?? []).flatMap((file) => files.get(file)?.ref ?? []);
          const user = message("user", [...(input.text ? [part("text", { text: input.text })] : []), ...attached.map((file) => part("file", { file }))]);
          chat.messages.push(user);
          chat.queue.push({ input, files: attached });
          for (const key of ["model", "effort", "access"]) if (input[key] !== undefined) chat.session[key] = input[key];
          Object.assign(chat.session, { title: chat.session.title || input.text?.slice(0, 50) || "Attachments", updated: now(), preview: input.text });
          live({ type: "message", session_id: chat.session.id, message: user });
          drain(chat);
          return json(res, { ok: true }, 202);
        }
        if (method === "POST" && path[3] === "permission") {
          const { part_id, option_id } = await read(req);
          if (chat.wait?.request.id !== part_id) return json(res, { error: "The request expired." }, 409);
          upsert(chat, chat.current.answer, { ...chat.wait.request, answer: option_id });
          chat.wait.continue(option_id);
          return json(res, { ok: true });
        }
        if (method === "POST" && path[3] === "stop") {
          if (chat.wait) upsert(chat, chat.current.answer, { ...chat.wait.request, answer: "gone" });
          if (chat.current) finish(chat, "", "Stopped.");
          return json(res, { ok: true });
        }
      }
    }
    if (path[0] === "agents") {
      if (method === "GET") return json(res, { types, connections, models, roles, features });
      if (path[1] === "models" && path[2] === "star" && method === "PUT") {
        const input = await read(req);
        const model = models.find((item) => item.id === input.id);
        if (!model) return json(res, { error: "Model not found." }, 404);
        model.starred = input.starred;
        emit({ type: "changed", what: "agents" });
        return json(res, { ok: true });
      }
      if (path[1] === "transcribe" && method === "POST") {
        const { file_id } = await read(req);
        return files.has(file_id) && features.voice ? json(res, { text: "Check the seedlings tomorrow morning." }) : json(res, { error: "Connect a voice model." }, 400);
      }
      if (path[1] === "features" && method === "PATCH") {
        features = { ...features, ...await read(req) };
        emit({ type: "changed", what: "agents" });
        return json(res, features);
      }
    }
    if (path[0] === "files" && method === "POST") {
      const request = new Request(url, { method, headers: req.headers, body: Readable.toWeb(req), duplex: "half" });
      const file = (await request.formData()).get("file");
      if (!(file instanceof File)) return json(res, { error: "Choose a file." }, 400);
      if (file.name === "fail.txt") return json(res, { error: "The demo upload failed." }, 503);
      const fileId = id();
      const ref = { id: fileId, url: "/files/" + fileId, name: file.name, mime: file.type, size: file.size };
      files.set(fileId, { ref, data: Buffer.from(await file.arrayBuffer()) });
      return json(res, ref, 201);
    }
    if (path[0] === "files" && method === "GET") {
      const file = files.get(path[1]);
      if (!file) return json(res, { error: "File not found." }, 404);
      res.writeHead(200, { "content-type": file.ref.mime || "application/octet-stream", "x-content-type-options": "nosniff",
        "content-disposition": /^(image\/(?:png|jpeg|gif|webp|avif)|audio\/[\w+-]+)$/i.test(file.ref.mime) ? "inline" : "attachment" });
      return res.end(file.data);
    }
    if (path[0] === "activity" && path[2] === "undo" && method === "POST") {
      activity.undone_at = now();
      emit({ type: "changed", what: "activity" });
      return json(res, activity);
    }
    const routes = {
      "/health": { ok: true }, "/settings": settings, "/onboarding": settings.onboarding, "/todos": todos,
      "/today": { today: todos, overdue: [], upcoming_reminders: [], new_captures: 0 }, "/heartbeat/runs": [heartbeat],
      "/heartbeat": { next_run: null, runs: [heartbeat] }, "/activity": [activity], "/reminders/due": [],
      "/captures": [], "/tools": [], "/notices": [], "/memory/tree": [], "/memory/graph": { nodes: [], edges: [] },
      "/memory/search": [{ title: "Field notes", path: "Garden/Field notes.md", excerpt: "Seed inventory" }],
    };
    return Object.hasOwn(routes, url.pathname) ? json(res, routes[url.pathname]) : json(res, { error: "Not found." }, 404);
  } catch (error) {
    console.error(error);
    if (!res.headersSent) json(res, { error: "The demo request failed." }, 500);
    else res.end();
  }
});

let web;
server.listen(webPort + 1, "127.0.0.1", () => {
  console.log("Chat demo API at " + endpoint);
  if (args.includes("--web")) {
    web = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-p", String(webPort)], {
      cwd: new URL("..", import.meta.url),
      env: { ...process.env, API_URL: endpoint, API_TOKEN: "fake-chat", SESSION_SECRET: "fake-chat-development-session-secret",
        APP_PASSWORD_HASH: hashSync("dev", 4), NEXT_DIST_DIR: ".next/dev-chatui-fake" },
      stdio: "inherit",
    });
    web.once("exit", (code) => { shutdown(); process.exitCode = code ?? 0; });
  }
});

function shutdown() {
  web?.kill();
  for (const client of clients) client.end();
  server.close();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
