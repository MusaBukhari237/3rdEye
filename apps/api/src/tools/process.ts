import { spawn, type ChildProcess } from "node:child_process";
import type { Who } from "../context.js";
import type { ToolManifest } from "@thirdeye/contract/tools";
import { WORKER_CODE } from "./worker-code.js";

export const IPC_LIMIT = 384 * 1024;
const REQUEST_LIMIT = 100;
const INTERVAL = 10_000;
const RUN_TIMEOUT = 120_000;

export type ToolAuthority = { ownerAction?: boolean; readOnly?: boolean; mailPage?: boolean; linkPage?: boolean; policy?: Who["policy"] };
type Handler = (method: string, input: unknown, signal: AbortSignal, authority?: ToolAuthority) => Promise<unknown>;
type Report = (method: string, input: unknown) => void;
interface Pending {
  authority?: ToolAuthority;
  signal?: AbortSignal;
  resolve(result: unknown): void;
  reject(error: Error): void;
  clear(): void;
  step?(input: unknown): void;
}

export class ToolProcess {
  private readonly child: ChildProcess;
  private readonly closed: Promise<void>;
  private readonly pending = new Map<number, Pending>();
  private readonly lifetime = new AbortController();
  private readonly ping: NodeJS.Timeout;
  private id = 0;
  private requests = 0;
  private windowEnd = Date.now() + INTERVAL;
  private ended = false;
  private stopping = false;
  private active = 0;
  private words = "";

  constructor(manifest: ToolManifest, root: string, entry: string, data: string,
    private readonly handle: Handler, private readonly report: Report, private readonly crashed: (why: string, words: string) => void,
  ) {
    const canRun = manifest.permissions.includes("run");
    const env: Record<string, string | undefined> = {};
    if (process.platform === "win32") {
      env.SystemRoot = process.env.SystemRoot;
      env.WINDIR = process.env.WINDIR;
    }
    if (canRun) env.PATH = process.env.PATH;
    this.child = spawn(process.execPath, [
      "--permission", "--no-addons", "--disable-proto=throw", "--max-old-space-size=192",
      `--allow-fs-read=${root}`, `--allow-fs-read=${data}`, `--allow-fs-write=${data}`,
      ...(canRun ? ["--allow-child-process", "--allow-worker"] : []),
      "--input-type=module", "--eval", WORKER_CODE, "--", entry, data, manifest.permissions.includes("network") ? "yes" : "no",
    ], { cwd: root, env: env as NodeJS.ProcessEnv, windowsHide: true, stdio: ["ignore", "ignore", "pipe", "ipc"] });
    // Why a tool died, for the log of whoever makes it.
    this.child.stderr!.setEncoding("utf8").on("data", (text: string) => { this.words = (this.words + text).slice(-1500); });

    this.closed = new Promise((resolve) => this.child.once("close", () => resolve()));
    this.child.on("message", (data) => void this.receive(data));
    this.child.on("error", () => this.fail("The tool could not start. Try again or check for an update."));
    this.child.on("exit", (code) => this.fail(code === 71 ? "The tool used more than 256 MB of memory." :
      code === 72 ? "The tool's scheduled work took too long." :
      "The tool stopped unexpectedly. Try again or check for an update."));
    this.child.on("disconnect", () => {
      if (!this.stopping && !this.ended) this.child.kill();
    });
    this.ping = setInterval(() => {
      if (!this.stopping) void this.call("ping", null, { timeout: 3500 }).catch(() => {});
    }, 5000);
    this.ping.unref();
  }

  private fail(reason: string) {
    if (this.ended) return;
    this.ended = true;
    clearInterval(this.ping);
    this.lifetime.abort();
    this.child.kill();
    for (const job of this.pending.values()) {
      job.clear();
      job.reject(new Error(reason));
    }
    this.pending.clear();
    if (!this.stopping) this.crashed(reason, this.words.trim());
  }

  private send(message: object) {
    if (!this.child.connected) return;
    this.child.send({ jsonrpc: "2.0", ...message }, () => {});
  }

  private async receive(data: unknown) {
    if (this.ended || !data || typeof data !== "object") return;
    const { jsonrpc, id, method, params, result, error, parent } = data as Record<string, unknown>;
    if (jsonrpc !== "2.0") return;
    if (Date.now() >= this.windowEnd) {
      this.requests = 0;
      this.windowEnd = Date.now() + INTERVAL;
    }
    if (++this.requests > REQUEST_LIMIT || Buffer.byteLength(JSON.stringify(data)) > IPC_LIMIT) {
      this.fail("The tool sent too many messages. Check for an update before trying again.");
      return;
    }
    if (method === "limit") {
      this.fail("The tool used more than 256 MB of memory.");
      return;
    }
    if (typeof id !== "number") {
      if (method === "step" && params && typeof params === "object" && "id" in params && typeof params.id === "number") {
        this.pending.get(params.id)?.step?.(params);
      } else if (method === "emit" || method === "log") this.report(method, params);
      return;
    }
    if (typeof method !== "string") {
      const job = this.pending.get(id);
      if (!job) return;
      this.pending.delete(id);
      job.clear();
      if (error) job.reject(new Error(typeof error === "object" && "message" in error && typeof error.message === "string"
        ? error.message : "The tool could not finish."));
      else job.resolve(result);
      return;
    }
    if (this.active >= 16) {
      this.send({ id, error: { code: -32000, message: "Too many requests at once. Try again." } });
      return;
    }
    this.active++;
    try {
      const request = typeof parent === "number" ? this.pending.get(parent) : undefined;
      const signal = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(RUN_TIMEOUT - 1000),
        ...(request?.signal ? [request.signal] : [])]);
      const result = await this.handle(method, params, signal, request?.authority);
      const limit = method === "apps.use" ? 1024 * 1024 : IPC_LIMIT - 1024;
      if (Buffer.byteLength(JSON.stringify(result ?? null)) > limit) throw new Error("There is too much data to send.");
      this.send({ id, result: result ?? null });
    } catch (cause) {
      this.send({ id, error: { code: -32000, message: cause instanceof Error ? cause.message.slice(0, 300) : "3rdEye could not finish." } });
    } finally {
      this.active--;
    }
  }

  call(method: string, params: unknown, options: { timeout?: number; signal?: AbortSignal; step?: Pending["step"]; authority?: ToolAuthority } = {}): Promise<unknown> {
    const { signal, timeout = RUN_TIMEOUT, step, authority } = options;
    if (this.ended || !this.child.connected) return Promise.reject(new Error("The tool is not running. Try again."));
    if (signal?.aborted) return Promise.reject(new Error("The action was stopped."));
    if (this.pending.size >= 24) return Promise.reject(new Error("The tool is busy. Try again in a moment."));
    if (Buffer.byteLength(JSON.stringify(params ?? null)) > IPC_LIMIT - 1024) return Promise.reject(new Error("The request is too large."));
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const abort = () => {
        this.pending.delete(id);
        clear();
        this.send({ method: "cancel", params: id });
        reject(new Error("The action was stopped."));
      };
      const timer = setTimeout(() => this.fail("The tool took too long to answer. Try again or check for an update."), timeout);
      const clear = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
      };
      this.pending.set(id, { resolve, reject, clear, step, authority, signal });
      signal?.addEventListener("abort", abort, { once: true });
      this.send({ id, method, params });
    });
  }

  async stop() {
    if (this.ended) return this.closed;
    this.stopping = true;
    try { await this.call("stop", null, { timeout: 1500 }); }
    catch { /* Force the worker to stop below. */ }
    finally { this.fail("The tool was switched off."); await this.closed; }
  }
}
