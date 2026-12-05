import { TransformStream } from "node:stream/web";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { DEFAULT_INHERITED_ENV_VARS, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { UnauthorizedError, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { fetch as request, Response } from "undici";
import { assertPublicUrl, publicDispatcher } from "../web/web.js";

export type Target = { url: string; headers?: Record<string, string>; privateOrigin?: string }
  | { command: string; args?: string[]; env?: Record<string, string> };

export function safeFetch(target: Extract<Target, { url: string }>): typeof fetch {
  return (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input);
    const local = url.origin === target.privateOrigin;
    if (!local) await assertPublicUrl(url);
    const signal = init?.signal
      ? AbortSignal.any([init.signal, AbortSignal.timeout(60_000)]) : AbortSignal.timeout(60_000);
    const response = await request(url, {
      ...init, signal, redirect: "error", dispatcher: local ? undefined : publicDispatcher,
    } as Parameters<typeof request>[1]);
    if (!response.body) return response;
    let total = 0;
    const body = response.body.pipeThrough(new TransformStream({
      transform(chunk: Uint8Array, controller) {
        total += chunk.byteLength;
        if (total > 4_000_000) throw new Error("The app sent too much data.");
        controller.enqueue(chunk);
      },
    }));
    return new Response(body, { status: response.status, headers: response.headers });
  }) as typeof fetch;
}

export class AppConnection {
  private client?: Client;
  private starting?: Promise<Client>;
  private tools?: Tool[];
  private revision = 0;
  private generation = 0;
  private idle?: ReturnType<typeof setTimeout>;

  constructor(private readonly target: Target, private readonly auth?: OAuthClientProvider) {}

  async close() {
    this.generation++;
    clearTimeout(this.idle);
    const client = this.client;
    this.client = undefined;
    this.tools = undefined;
    if (client) await client.close().catch(() => {});
  }

  private async start(): Promise<Client> {
    const generation = this.generation;
    const target = this.target;
    const fetchRemote: typeof fetch = async (input, init) => {
      if (!("url" in target)) throw new Error();
      const response = await safeFetch(target)(input, init);
      if (!this.auth && response.status === 401) {
        await response.body?.cancel();
        throw new UnauthorizedError();
      }
      return response;
    };
    const transports = "url" in target
      ? [() => new StreamableHTTPClientTransport(new URL(target.url), {
          authProvider: this.auth, fetch: fetchRemote, requestInit: { headers: target.headers },
        }),
        () => new SSEClientTransport(new URL(target.url), {
          authProvider: this.auth, fetch: fetchRemote, requestInit: { headers: target.headers },
        })]
      : [() => {
          const inherited = [...DEFAULT_INHERITED_ENV_VARS, "LOGONSERVER", "USERDOMAIN", "WINDIR"];
          const blank = Object.fromEntries(inherited.map((key) => [key, ""]));
          return new StdioClientTransport({ ...target, env: { ...blank, ...target.env },
            stderr: "ignore", maxBufferSize: 4_000_000 });
        }];
    for (const create of transports) {
      const client = new Client({ name: "3rdEye", version: "3.0.0" });
      const transport = create();
      client.onclose = () => {
        if (this.client === client) {
          this.client = undefined;
          this.tools = undefined;
        }
      };
      client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
        this.revision++;
        this.tools = undefined;
      });
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([client.connect(transport), new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("The app took too long.")), 12_000);
        })]);
        if (generation !== this.generation) throw new Error("The app was closed.");
        this.client = client;
        return client;
      } catch (error) {
        await client.close().catch(() => {});
        if (generation !== this.generation) throw new Error("The app was closed.");
        if (error instanceof Error && error.name === "UnauthorizedError") throw error;
      } finally {
        clearTimeout(timer);
      }
    }
    throw new Error("Could not reach the app. Check its settings and try again.");
  }

  private async ready() {
    const client = this.client ?? await (this.starting ??= this.start().finally(() => { this.starting = undefined; }));
    clearTimeout(this.idle);
    this.idle = setTimeout(() => { void this.close(); }, 600_000);
    this.idle.unref();
    return client;
  }

  async list() {
    const client = await this.ready();
    if (this.tools) return this.tools;
    const revision = this.revision;
    const tools: Tool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const result = await client.listTools({ cursor }, { timeout: 8000 });
      tools.push(...result.tools);
      if (!(cursor = result.nextCursor)) break;
    }
    if (revision === this.revision && this.client === client) this.tools = tools;
    return tools;
  }

  async use(name: string, args: Record<string, unknown>, signal?: AbortSignal) {
    try {
      return await (await this.ready()).callTool({ name, arguments: args }, undefined, { timeout: 30_000, signal });
    } catch {
      await this.close();
      throw new Error("The app did not confirm the action. Check what happened there before trying again.");
    }
  }
}
