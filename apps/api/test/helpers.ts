import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AgentsState, Features } from "@thirdeye/contract/agents";
import type { FileRef } from "@thirdeye/contract/chat";
import type { LiveEvent } from "@thirdeye/contract/live";
import { afterEach } from "vitest";
import type { z } from "zod";
import { createApp, createContext, createModules } from "../src/app.js";
import type { Config } from "../src/config.js";
import { type AgentReply, type AgentRun, type AgentsService, AgentError } from "../src/context.js";
import { openDatabase } from "../src/db/index.js";
import { silentLogger } from "../src/log.js";
import { MemoryVault } from "../src/memory/vault.js";
import { SecretStore } from "../src/secrets.js";

export const API_TOKEN = "test-api-token-0123456789";
export const MCP_TOKEN = "test-mcp-token-0123456789";

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

export function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "thirdeye-test-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

export const testConfig = (overrides: Partial<Config> = {}): Config => ({
  host: "127.0.0.1", apiToken: API_TOKEN, mcpToken: MCP_TOKEN, dataDir: "unused", vaultDir: "unused",
  vapid: { publicKey: "public-key", privateKey: "private-key", subject: "mailto:test@example.com" },
  geminiApiKey: null, port: 0, ytDlpPath: "yt-dlp", ffmpegPath: "ffmpeg", ffprobePath: "ffprobe", ...overrides,
});

/** Stands in for real models. Set `answer` to decide what they say; every run is kept in `runs`. */
export class FakeAgents implements AgentsService {
  readonly runs: AgentRun[] = [];
  answer: (run: AgentRun) => string | Promise<string> = () => "ok";
  model: string | null = "fake/model";
  on: Features = { chat: true, vision: true, voice: true, video: true, image: true };
  async state(): Promise<AgentsState> {
    return { types: [], connections: [], models: [], roles: {} as AgentsState["roles"], features: this.on };
  }
  features() { return this.on; }
  resolve() { return this.model ? { model: this.model, effort: "" } : null; }
  async run(run: AgentRun): Promise<AgentReply> {
    this.runs.push(run);
    if (!this.model) throw new AgentError("No AI account is connected");
    return { text: await this.answer(run), parts: [], model: this.model };
  }
  async json<T>(run: Omit<AgentRun, "can">, schema: z.ZodType<T>) {
    const { text, model } = await this.run({ ...run, can: "none" });
    return { value: schema.parse(JSON.parse(text)), model };
  }
  async hear() { return "what was said"; }
  async see() { return "what is in it"; }
  async draw(): Promise<FileRef> { throw new AgentError("No model that makes pictures is connected"); }
}

/** The whole API on a temporary folder with fake models. `live` collects every event. */
export function testApp(options: { config?: Partial<Config>; agents?: AgentsService; pingMs?: number } = {}) {
  const dir = tempDir();
  const config = testConfig({ dataDir: path.join(dir, "data"), vaultDir: path.join(dir, "vault"), ...options.config });
  const db = openDatabase(path.join(config.dataDir, "home.db"));
  const vault = new MemoryVault(config.vaultDir, config.dataDir);
  const ctx = createContext({ config, db, vault, logger: silentLogger, secrets: new SecretStore(config.dataDir, config.secretsKey) });
  const agents = options.agents ?? new FakeAgents();
  // Keep the fake in place when the agents module sets the real service.
  Object.defineProperty(ctx, "agents", { get: () => agents, set: () => {} });
  const events: LiveEvent[] = [];
  ctx.live.subscribe((event) => events.push(event));
  const modules = createModules(ctx);
  const app = createApp(ctx, modules, { pingMs: options.pingMs });
  cleanups.push(async () => {
    await Promise.allSettled(modules.map((module) => module.stop?.()));
    db.close();
  });
  /** `token: null` sends none. */
  const request = async (method: string, url: string, body?: unknown, token: string | null = API_TOKEN) => {
    const response = await app.request(url, {
      method,
      headers: { ...(token === null ? {} : { authorization: `Bearer ${token}` }), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let value: any = text;
    try { value = JSON.parse(text); } catch { /* not JSON */ }
    return { status: response.status, body: value };
  };
  return { app, ctx, config, db, vault, agents: agents as FakeAgents, modules, live: events, request };
}
