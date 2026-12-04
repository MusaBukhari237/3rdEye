import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Db } from "../db/index.js";
import { createMcpServer, type McpOptions } from "../mcp/server.js";
import type { ModelTool } from "./completions.js";

export async function connectTools(db: Db, options: McpOptions) {
  const server = createMcpServer(db, { ...options, pageReader: true });
  const client = new Client({ name: "thirdeye-runtime", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const close = async () => { await Promise.allSettled([client.close(), server.close()]); };
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const { tools } = await client.listTools();
    const names = new Map<string, string>();
    const definitions = tools.map(({ name, description, inputSchema }): ModelTool => {
      const modelName = name === "page_read" ? name : `home_${name}`;
      names.set(modelName, name);
      return { type: "function", function: { name: modelName, description, parameters: inputSchema } };
    });
    return {
      definitions, close,
      async call(modelName: string, args: Record<string, unknown>, signal: AbortSignal): Promise<{ text: string; error: boolean }> {
        const name = names.get(modelName);
        if (!name) return { text: "Unknown tool", error: true };
        try {
          // Once a mutation starts, capture its activity receipt even if the turn is stopped.
          const canCancel = name === "page_read" || name === "mail_list" || name === "mail_read";
          const response = await client.callTool({ name, arguments: args }, undefined, canCancel ? { signal } : undefined);
          const blocks = Array.isArray(response.content) ? response.content : [];
          const output = blocks.flatMap((block) => block?.type === "text" && typeof block.text === "string" ? [block.text] : []).join("\n");
          return { text: output.slice(0, 80_000), error: response.isError === true };
        } catch {
          return { text: signal.aborted ? "The turn was stopped" : "The tool failed to respond", error: true };
        }
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
