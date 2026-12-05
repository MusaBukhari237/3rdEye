import type { Job } from "@thirdeye/contract/agents";
import { ulid } from "ulid";
import { AgentError } from "../context.js";
import { badRequest, notFound } from "../errors.js";
import type { Live } from "../live.js";
import { killTree, startProcess, type Command } from "./process.js";

type ActiveJob = { job: Job; controller: AbortController; task?: Promise<void>; write?: (text: string) => void };
export class Jobs {
  private readonly entries = new Map<string, ActiveJob>();
  constructor(private readonly live: Live) {}

  run(kind: Job["kind"], title: string, ref: string, key: string,
    work: (entry: ActiveJob, signal: AbortSignal) => Promise<void>): Job {
    const current = this.entries.get(key);
    if (current && ["running", "waiting"].includes(current.job.status)) return current.job;
    const entry: ActiveJob = { controller: new AbortController(), job: {
      id: ulid(), kind, title, status: "running", lines: [], url: "", code: "", asks: "", error: "", ref,
    } };
    if (current) { this.entries.delete(key); this.entries.set(current.job.id, current); }
    this.entries.set(key, entry);
    for (const [id, old] of this.entries) {
      if (this.entries.size <= 100) break;
      if (!["running", "waiting"].includes(old.job.status)) this.entries.delete(id);
    }
    this.emit(entry);
    entry.task = Promise.resolve().then(async () => {
      const signal = AbortSignal.any([entry.controller.signal, AbortSignal.timeout(10 * 60_000)]);
      try {
        await work(entry, signal);
        entry.job.status = signal.aborted ? "stopped" : "done";
      } catch (error) {
        entry.job.status = entry.controller.signal.aborted ? "stopped" : "failed";
        if (entry.job.status === "failed") entry.job.error = error instanceof AgentError ? error.message : "This step did not finish. Try again.";
      } finally {
        entry.job.url = entry.job.code = entry.job.asks = "";
        entry.write = undefined;
        this.emit(entry);
      }
    });
    return entry.job;
  }

  get(id: string): ActiveJob {
    const entry = [...this.entries.values()].find((value) => value.job.id === id);
    if (!entry) throw notFound("Job");
    return entry;
  }

  async cancel(id: string): Promise<Job> {
    const entry = this.get(id);
    entry.controller.abort();
    await entry.task;
    return entry.job;
  }

  async stopSignin(ref: string) {
    const job = this.entries.get("signin:" + ref);
    job?.controller.abort();
    await job?.task;
  }

  async stop() {
    for (const entry of this.entries.values()) entry.controller.abort();
    await Promise.all([...this.entries.values()].map((entry) => entry.task));
  }

  input(id: string, text: string): Job {
    const entry = this.get(id);
    if (entry.job.status !== "waiting" || !entry.job.asks || !entry.write) throw badRequest("This step is not waiting for you to type anything.");
    entry.write(text);
    entry.job.asks = "";
    entry.job.status = "running";
    this.emit(entry);
    return entry.job;
  }

  line(entry: ActiveJob, line: string) {
    entry.job.lines = [...entry.job.lines, line].slice(-30);
    this.emit(entry);
  }

  async signIn(entry: ActiveJob, command: Command, env: NodeJS.ProcessEnv, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    const child = startProcess(command, { env });
    child.stdin.on("error", () => {});
    return new Promise((resolve, reject) => {
      let tail = "";
      entry.write = (text) => child.stdin.write(text + "\n");
      const output = (chunk: Buffer) => {
        tail = (tail + chunk.toString().replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")).slice(-4000);
        // Raw output can contain credentials. Publish only known sign-in fields and a short status.
        const address = tail.match(/https:\/\/[^\s<>"\x1b]+/gi)?.map((candidate) => URL.parse(candidate.replace(/[).,]+$/, "")))
          .find((url) => url && !url.username && !url.password && /(^|\.)(?:openai\.com|chatgpt\.com|anthropic\.com|claude\.ai|google\.com|x\.ai|grok\.com|opencode\.ai|github\.com)$/.test(url.hostname) &&
            !/(?:access_token|refresh_token|id_token|api_key|client_secret|[?&]code=)/i.test(url.href));
        const deviceCode = /(?:one-time code|device code|user code|enter this code|enter code|code below)[\s:]*\r?\n?\s*([A-Z0-9]{3,6}-[A-Z0-9]{3,6})\b/i.exec(tail)?.[1];
        const asks = /(?:paste|enter|type)\s+(?:the\s+)?(?:authorization|verification|authentication|callback)\s+(?:code|url)\s*(?:here)?\s*:\s*$/i.test(tail);
        const url = address?.href ?? entry.job.url;
        const code = deviceCode ?? entry.job.code;
        const prompt = asks ? "Paste the sign-in code or address" : entry.job.asks;
        if (url === entry.job.url && code === entry.job.code && prompt === entry.job.asks) return;
        Object.assign(entry.job, { url, code, asks: prompt, status: "waiting" });
        if (!entry.job.lines.includes("Finish signing in to your account.")) this.line(entry, "Finish signing in to your account.");
        else this.emit(entry);
      };
      child.stdout.on("data", output);
      child.stderr.on("data", output);
      const abort = () => { void killTree(child).finally(() => reject(signal.reason)); };
      child.once("error", reject);
      child.once("close", (code) => {
        signal.removeEventListener("abort", abort);
        if (signal.aborted) return;
        if (code === 0) resolve();
        else reject(new AgentError("Sign-in did not finish. Try again or sign in from the program."));
      });
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
    });
  }

  private emit(entry: ActiveJob) {
    this.live.emit({ type: "job", job: { ...entry.job, lines: [...entry.job.lines] } });
  }
}
