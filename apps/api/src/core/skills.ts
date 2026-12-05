/** The list of things agents can do with 3rdEye, and the MCP server that offers it. */
import { randomBytes } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { Skill, SkillsService, Who } from "../context.js";
import { errorMessage } from "../errors.js";
import { sameSecret } from "../http/util.js";

const MAX_RESULT = 80_000;

interface SkillSession {
  who: Who;
  only?: Set<string>;
}

export class Skills implements SkillsService {
  private readonly skills = new Map<string, Skill>();
  private readonly sessions = new Map<string, SkillSession>();
  /** Where agents on this machine reach us. Set when the server listens. */
  url = "";

  constructor(private readonly mcpToken: string) {}

  list(): Skill[] {
    return [...this.skills.values()];
  }

  add(skills: Skill[]): () => void {
    for (const skill of skills) {
      if (this.skills.has(skill.name)) throw new Error(`Two skills are called ${skill.name}`);
      this.skills.set(skill.name, skill);
    }
    return () => {
      for (const skill of skills) if (this.skills.get(skill.name) === skill) this.skills.delete(skill.name);
    };
  }

  session(who: Who, only?: string[]): { url: string; token: string; end(): void } {
    const token = `s_${randomBytes(32).toString("base64url")}`;
    this.sessions.set(token, { who, ...(only ? { only: new Set(only) } : {}) });
    return { url: this.url, token, end: () => void this.sessions.delete(token) };
  }

  /** Run one skill with input that hasn't been checked yet. */
  async call(skill: Skill, input: Record<string, unknown>, who: Who): Promise<{ text: string; failed: boolean }> {
    try {
      who.signal?.throwIfAborted();
      await who.policy?.before?.(skill, input);
      // The turn may have been stopped while the owner was deciding.
      who.signal?.throwIfAborted();
      const value = await skill.run(input, who);
      who.policy?.after?.(skill, value);
      return { text: (typeof value === "string" ? value : JSON.stringify(value ?? { ok: true })).slice(0, MAX_RESULT), failed: false };
    } catch (error) {
      return { text: errorMessage(error), failed: true };
    }
  }

  private server({ who, only }: SkillSession): McpServer {
    const server = new McpServer({ name: "3rdeye", version: "3.0.0" }, {
      instructions: "3rdEye is the owner's memory and to-do list. Look here first for what they are working on, what is pending, "
        + "people, projects, decisions and preferences. Save what will matter later.",
    });
    for (const skill of this.skills.values()) {
      if (only && !only.has(skill.name)) continue;
      server.registerTool(skill.name, {
        description: skill.about, inputSchema: skill.input,
        annotations: { readOnlyHint: !skill.writes, destructiveHint: skill.risky === true },
      }, async (input: Record<string, unknown>, extra: { signal: AbortSignal }) => {
        const { text, failed } = await this.call(skill, input, {
          ...who, signal: who.signal ? AbortSignal.any([who.signal, extra.signal]) : extra.signal,
        });
        return { content: [{ type: "text" as const, text }], isError: failed };
      });
    }
    return server;
  }

  /** POST /mcp. The main token is for other AI apps; session tokens are for agents we start. */
  async handle(request: Request): Promise<Response> {
    const token = /^Bearer[ ]+(.+)$/i.exec(request.headers.get("authorization") ?? "")?.[1]?.trim() ?? "";
    const session = this.sessions.get(token) ?? (token && sameSecret(token, this.mcpToken) ? { who: { actor: "mcp" } } : undefined);
    if (!session) return Response.json({ error: "Unauthorized" }, { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
    if (request.method !== "POST") {
      return Response.json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null },
        { status: 405, headers: { allow: "POST" } });
    }
    const server = this.server(session);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    try {
      return await transport.handleRequest(request);
    } finally {
      await server.close();
    }
  }
}
