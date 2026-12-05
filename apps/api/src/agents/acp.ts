import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { AgentError } from "../context.js";
import { killTree, startProcess, type Command } from "./process.js";

type Rpc = { id?: string | number; method?: string; params?: unknown; result?: unknown; error?: { code?: number; message?: string; data?: unknown } };

export class AcpError extends Error {
  constructor(readonly code: number | undefined, message: string) { super(message); }
}
type Waiter = { resolve(value: unknown): void; reject(error: unknown): void };

export class Acp {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<number, Waiter>();
  private serial = 0;
  private buffer = "";
  private closing?: Promise<void>;
  private closed = false;
  private readonly decoder = new StringDecoder("utf8");
  onClose?: () => void;
  onUpdate?: (update: Record<string, unknown>) => void;
  onPermission?: (params: Record<string, unknown>) => Promise<unknown>;

  constructor(command: Command, env: NodeJS.ProcessEnv) {
    this.child = startProcess(command, { env });
    this.child.stdout.on("data", (chunk: Buffer) => this.receive(this.decoder.write(chunk)));
    this.child.stderr.resume();
    this.child.stdin.on("error", () => this.fail());
    this.child.on("error", () => this.fail());
    this.child.on("exit", () => this.fail());
  }

  get alive() { return !this.closed; }

  request<T>(method: string, params: unknown, signal: AbortSignal): Promise<T> {
    signal.throwIfAborted();
    if (this.closed) return Promise.reject(new AgentError("The AI program closed. Try again."));
    const id = ++this.serial;
    return new Promise<T>((resolve, reject) => {
      const abort = () => this.pending.get(id)?.reject(signal.reason);
      const finish = () => {
        this.pending.delete(id);
        signal.removeEventListener("abort", abort);
      };
      this.pending.set(id, {
        resolve: (result) => { finish(); resolve(result as T); },
        reject: (error) => { finish(); reject(error); },
      });
      signal.addEventListener("abort", abort, { once: true });
      this.write({ method, params, id });
    });
  }

  notify(method: string, params: unknown): void {
    this.write({ method, params });
  }

  close(): Promise<void> {
    this.fail();
    return this.closing ??= killTree(this.child);
  }

  private fail() {
    if (this.closed) return;
    this.closed = true;
    this.onClose?.();
    for (const pending of this.pending.values()) pending.reject(new AgentError("The AI program closed. Try again."));
  }

  private write(message: Rpc) {
    if (!this.closed) this.child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  }

  private receive(text: string) {
    this.buffer += text;
    if (this.buffer.length > 32 * 1024 * 1024) { void this.close(); return; }
    const lines = this.buffer.split("\n");
    this.buffer = lines.pop()!;
    for (const line of lines) {
      if (!line.trim()) continue;
      let rpc: Rpc;
      try { rpc = JSON.parse(line) as Rpc; } catch { continue; }
      if (!rpc || typeof rpc !== "object") continue;
      if (rpc.method) {
        if (rpc.id === undefined) {
          if (rpc.method === "session/update" && rpc.params && typeof rpc.params === "object") {
            try { this.onUpdate?.(rpc.params as Record<string, unknown>); } catch { /* A malformed update must not kill the server. */ }
          }
        } else if (rpc.method === "session/request_permission") {
          const id = rpc.id;
          const cancelled = { outcome: { outcome: "cancelled" } };
          void Promise.resolve().then(() => this.onPermission?.((rpc.params ?? {}) as Record<string, unknown>))
            .then((answer) => this.write({ id, result: answer ?? cancelled }), () => this.write({ id, result: cancelled }));
        } else {
          this.write({ id: rpc.id, error: { message: "This action is not available", code: -32601 } });
        }
      } else if (typeof rpc.id === "number") {
        const pending = this.pending.get(rpc.id);
        if (rpc.error) {
          let detail = "";
          try { detail = JSON.stringify(rpc.error.data ?? "").slice(0, 8_000); } catch { /* Unusable details. */ }
          pending?.reject(new AcpError(rpc.error.code, (rpc.error.message ?? "Failed request") + " " + detail));
        } else pending?.resolve(rpc.result);
      }
    }
  }
}

type Slot = { acp: Acp; held: boolean; timer?: NodeJS.Timeout; initialize: Promise<unknown>; touched: number };
type QueueItem = { id: string; profile: string; command: Command; env: NodeJS.ProcessEnv; signal: AbortSignal; resolve(slot: Slot): void; reject(error: unknown): void; abort(): void };

export class AcpPool {
  private readonly slots = new Map<string, Slot>();
  private readonly active = new Set<string>();
  private readonly queued: QueueItem[] = [];
  private readonly closing = new Set<Promise<void>>();
  private stopped = false;

  constructor(private readonly max = 3, private readonly idleMs = 45_000) {}

  async use<T>(id: string, profile: string, command: Command, env: NodeJS.ProcessEnv, signal: AbortSignal,
    work: (acp: Acp, init: unknown) => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    if (this.stopped) throw new AgentError("3rdEye is closing.");
    if (this.queued.length >= 32) throw new AgentError("Too many AI requests are waiting. Try again.");
    const slot = await new Promise<Slot>((resolve, reject) => {
      const item: QueueItem = { id, profile, command, env, signal, resolve, reject, abort: () => {
        const index = this.queued.indexOf(item);
        if (index !== -1) this.queued.splice(index, 1);
        reject(signal.reason);
      } };
      signal.addEventListener("abort", item.abort, { once: true });
      this.queued.push(item);
      this.drain();
    });
    try {
      const init = await slot.initialize;
      signal.throwIfAborted();
      return await work(slot.acp, init);
    } catch (error) {
      if (signal.aborted || !slot.acp.alive) this.discard(id, slot);
      throw error;
    } finally {
      slot.acp.onUpdate = undefined;
      slot.acp.onPermission = undefined;
      slot.held = false;
      slot.touched = Date.now();
      this.active.delete(id);
      const key = id + ":" + profile;
      if (this.slots.get(key) === slot) {
        slot.timer = setTimeout(() => this.discard(id, slot), this.idleMs);
        slot.timer.unref();
      }
      this.drain();
    }
  }

  async drop(id: string) {
    await Promise.all([...this.slots].filter(([key]) => key.startsWith(id + ":")).map(([, slot]) => this.discard(id, slot)));
  }

  async stop() {
    this.stopped = true;
    for (const item of this.queued.splice(0)) {
      item.signal.removeEventListener("abort", item.abort);
      item.reject(new AgentError("3rdEye is closing."));
    }
    for (const [key, slot] of this.slots) this.discard(key.split(":")[0]!, slot);
    await Promise.all(this.closing);
  }

  private discard(id: string, slot: Slot) {
    for (const [key, value] of this.slots) if (key.startsWith(id + ":") && value === slot) this.slots.delete(key);
    clearTimeout(slot.timer);
    const task = slot.acp.close();
    this.closing.add(task);
    void task.finally(() => this.closing.delete(task));
    return task;
  }

  private drain() {
    while (!this.stopped && this.active.size < this.max) {
      const index = this.queued.findIndex((item) => !this.active.has(item.id));
      if (index < 0) return;
      const [{ id, profile, command, env, signal, resolve, reject, abort }] = this.queued.splice(index, 1) as [QueueItem];
      signal.removeEventListener("abort", abort);
      try {
        const key = id + ":" + profile;
        let slot = this.slots.get(key);
        if (slot && !slot.acp.alive) { this.discard(id, slot); slot = undefined; }
        if (!slot) {
          // A profile switch discards the old process so its tools can never carry over.
          void this.drop(id);
          if (this.slots.size >= this.max) {
            const oldest = [...this.slots].filter(([, item]) => !item.held).sort((a, b) => a[1].touched - b[1].touched)[0];
            if (oldest) this.discard(oldest[0].split(":")[0]!, oldest[1]);
          }
          const acp = new Acp(command, env);
          const initialize = acp.request("initialize", {
            protocolVersion: 1, clientInfo: { name: "3rdeye", version: "3.0.0" },
            clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
          }, AbortSignal.any([signal, AbortSignal.timeout(20_000)])).catch((error: unknown) => {
            void acp.close();
            throw error;
          });
          slot = { acp, initialize, held: true, touched: Date.now() };
          this.slots.set(key, slot);
        }
        clearTimeout(slot.timer);
        slot.held = true;
        this.active.add(id);
        resolve(slot);
      } catch (error) { reject(error); }
    }
  }
}
