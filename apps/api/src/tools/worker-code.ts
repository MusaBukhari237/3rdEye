// Kept as JavaScript so the same entry point works from tsx, the bundled API, and a packaged app.
export const WORKER_CODE = String.raw`
import { AsyncLocalStorage } from "node:async_hooks";
import { createWriteStream, realpathSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { syncBuiltinESMExports, createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const [entry, dir, allowNetwork] = process.argv.slice(1);
const send = process.send.bind(process);
const exit = process.exit.bind(process);
const rss = process.memoryUsage.rss.bind(process.memoryUsage);
const schedule = setTimeout.bind(globalThis);
const limit = 256 * 1024 * 1024;

if (allowNetwork !== "yes") {
  const denied = () => { throw new Error("This tool does not have permission to use the network."); };
  const require = createRequire(pathToFileURL(entry));
  const guarded = Object.entries({
    net: ["Socket", "Server", "connect", "createConnection", "createServer"],
    tls: ["TLSSocket", "Server", "connect", "createServer"],
    http: ["Agent", "ClientRequest", "Server", "get", "request", "createServer"],
    https: ["Agent", "Server", "get", "request", "createServer"],
    http2: ["connect", "createServer", "createSecureServer"],
    dgram: ["Socket", "createSocket"],
    dns: ["Resolver", "lookup", "lookupService", "resolve", "reverse"],
    "dns/promises": ["Resolver", "lookup", "lookupService", "resolve", "reverse"],
  }).map(([name, keys]) => [require("node:" + name), keys]);
  for (const [module, keys] of guarded) {
    for (const key of new Set([...keys, ...Object.keys(module).filter((key) => key.startsWith("resolve"))])) {
      if (typeof module[key] === "function") module[key] = denied;
    }
  }
  syncBuiltinESMExports();
  globalThis.fetch = denied;
  globalThis.WebSocket = denied;
  globalThis.EventSource = denied;
}

function report(method, params) {
  const message = { jsonrpc: "2.0", method, params };
  try {
    // Prevent a faulty tool from queuing multi-megabyte notifications in the parent.
    if (Buffer.byteLength(JSON.stringify(message)) <= 384 * 1024) send(message);
  } catch {}
}

setInterval(() => {
  if (rss() <= limit) return;
  report("limit", "memory");
  schedule(() => exit(71), 10);
}, 125);

process.channel.ref();
process.on("disconnect", () => exit(0));
process.on("uncaughtException", () => exit(70));
process.on("unhandledRejection", () => exit(70));

const calling = new AsyncLocalStorage();
const jobs = new Map();
const inbound = new Map();
const skills = new Map();
const timers = new Set();
const lifecycle = new AbortController();
let sequence = 0;
let heartbeat;
let tool;

function request(method, params) {
  if (jobs.size >= 24) return Promise.reject(new Error("Too many requests at once."));
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timeout = schedule(() => {
      jobs.delete(id);
      reject(new Error("3rdEye took too long to answer. Try again."));
    }, 115000);
    jobs.set(id, { resolve, reject, timeout });
    const message = { jsonrpc: "2.0", id, method, params, parent: calling.getStore()?.id };
    try {
      if (Buffer.byteLength(JSON.stringify(message)) > 384 * 1024) throw new Error("This request is too large.");
      send(message);
    } catch (error) {
      clearTimeout(timeout);
      jobs.delete(id);
      reject(error);
    }
  });
}

const group = (name, ...methods) =>
  Object.fromEntries(methods.map((method) => [method, (...args) => request(name + "." + method, args)]));

async function addSkills(name, skill) {
  const entries = typeof name === "string" ? [[name, skill]] : Object.entries(name);
  for (const [id, definition] of entries) {
    if (skills.has(id)) throw new Error("A skill already uses the name " + id + ".");
    if (typeof definition?.run !== "function") throw new Error("A skill needs a run function.");
    const { run, ...info } = definition;
    await request("skills.add", [id, info]);
    skills.set(id, run);
  }
}

function every(ms, fn) {
  if (timers.size >= 24) throw new Error("This tool has too many timers.");
  if (!Number.isFinite(ms) || ms < 1000 || ms > 86400000 || typeof fn !== "function") {
    throw new Error("Set a timer between one second and one day.");
  }
  const timer = { id: undefined };
  const stop = () => { clearTimeout(timer.id); timers.delete(timer); };
  const tick = async () => {
    const deadline = schedule(() => exit(72), 120000);
    try { await fn(); }
    catch (error) { report("log", "Scheduled work failed: " + String(error?.message ?? error).slice(0, 300)); }
    finally {
      clearTimeout(deadline);
      if (timers.has(timer)) timer.id = schedule(tick, ms);
    }
  };
  timers.add(timer);
  timer.id = schedule(tick, ms);
  return stop;
}

const privateDirectory = realpathSync(dir);
const uploadPattern = /^\.upload-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

async function upload({ name, mime, data }) {
  const transfer = ".upload-" + randomUUID();
  const filename = join(privateDirectory, transfer);
  const parts = data instanceof Uint8Array ? [data] : data;
  if (!parts?.[Symbol.iterator] && !parts?.[Symbol.asyncIterator]) throw new Error("Give 3rdEye a file to save.");
  try {
    let size = 0;
    await pipeline(Readable.from(parts), async function* (input) {
      for await (const chunk of input) {
        if (!(chunk instanceof Uint8Array)) throw new Error("The file could not be read.");
        size += chunk.byteLength;
        if (size > 200 * 1024 * 1024) throw new Error("Files must be smaller than 200 MB.");
        yield chunk;
      }
    }, createWriteStream(filename, { flags: "wx", mode: 0o600 }), { signal: calling.getStore()?.signal ?? lifecycle.signal });
    return await request("files.upload", [{ name, mime, transfer }]);
  } finally {
    await rm(filename, { force: true }).catch(() => {});
  }
}

const ai = group("ai", "ask", "hear", "see", "draw");
const base = Object.freeze({
  dir: privateDirectory,
  environment: () => request("environment", []),
  todos: group("todos", "list", "add", "update"),
  apps: group("apps", "list", "find", "use", "connect"),
  chats: group("chats", "list", "read"),
  memory: group("memory", "search", "read", "write", "append"),
  captures: group("captures", "list", "add"),
  ai, agents: ai,
  files: {
    ...group("files", "url"),
    read: async (file) => Buffer.from(await request("files.read", [file]), "base64"),
    upload,
  },
  storage: group("storage", "get", "set", "delete", "list"),
  secrets: group("secrets", "get", "set"),
  settings: group("settings", "get", "set"),
  network: group("network", "fetch", "probe"),
  chat: group("chat", "open"),
  ...group("tool", "status", "badge", "problem", "setupDone", "notify", "holdNotices", "call"),
  skills: { add: addSkills },
  heartbeat: {
    async register(handler) {
      if (typeof handler !== "function") throw new Error("Heartbeat needs a function.");
      if (heartbeat) throw new Error("This tool already has a heartbeat part.");
      await request("heartbeat.register", []);
      heartbeat = handler;
    },
  },
  every,
  emit(event, data) { report("emit", { event, data }); },
  log(message) { report("log", String(message).slice(0, 500)); },
});

const context = (signal = lifecycle.signal) => Object.freeze({ ...base, signal });

async function handle(method, params, signal, id) {
  const ctx = context(signal);
  switch (method) {
    case "start":
      for (const name of await readdir(privateDirectory)) {
        if (uploadPattern.test(name)) await rm(join(privateDirectory, name), { force: true }).catch(() => {});
      }
      tool = (await import(pathToFileURL(entry).href)).default;
      if (!tool || typeof tool !== "object") throw new Error("Export the tool as the default value.");
      if (tool.skills) await addSkills(tool.skills);
      if (tool.heartbeat) await base.heartbeat.register(tool.heartbeat);
      await tool.start?.(context());
      return true;
    case "stop":
      lifecycle.abort();
      for (const timer of timers) clearTimeout(timer.id);
      timers.clear();
      await tool?.stop?.(ctx);
      return true;
    case "ping": return true;
    case "command": return tool?.command?.(ctx, params);
    case "settingsChanged": return tool?.settingsChanged?.(ctx);
    case "heartbeat": {
      if (!heartbeat) throw new Error("The tool has no heartbeat part.");
      return heartbeat(ctx, {
        id: params.id, since: new Date(params.since), signal,
        step(kind, title, detail) { report("step", { id, kind, title, detail }); },
      });
    }
    case "skill": {
      const run = skills.get(params.name);
      if (!run) throw new Error("The tool has no skill called " + params.name + ".");
      return run(ctx, params.input);
    }
    case "method": {
      if (!Object.hasOwn(tool?.methods ?? {}, params.name) || typeof tool.methods[params.name] !== "function") {
        throw new Error("This tool has no action called " + params.name + ".");
      }
      return tool.methods[params.name](ctx, params.input);
    }
    default: throw new Error("Unknown action.");
  }
}

process.on("message", async (message) => {
  if (message?.jsonrpc !== "2.0") return;
  const { id, method, params, result, error } = message;
  if (method === "cancel") {
    inbound.get(params)?.abort();
    return;
  }
  if (!method) {
    const job = jobs.get(id);
    if (!job) return;
    jobs.delete(id);
    clearTimeout(job.timeout);
    if (error) job.reject(new Error(error.message));
    else job.resolve(result);
    return;
  }
  const controller = new AbortController();
  inbound.set(id, controller);
  try {
    const result = await calling.run({ id, signal: controller.signal }, () => handle(method, params, controller.signal, id));
    const reply = { jsonrpc: "2.0", id, result: result ?? null };
    if (Buffer.byteLength(JSON.stringify(reply)) > 384 * 1024) throw new Error("The tool returned too much data.");
    send(reply);
  } catch (error) {
    // Only relay errors we made from host replies or known protocol messages.
    const message = error instanceof Error && !params?.private ? error.message.slice(0, 300) : "The tool could not finish.";
    send({ jsonrpc: "2.0", id, error: { code: -32000, message } });
  } finally {
    inbound.delete(id);
  }
});
`;
