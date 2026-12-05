import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import { ulid } from "ulid";
import type { PromptPart } from "../context.js";
import { AgentError, type AppContext } from "../context.js";
import { readCompletion, type ContentPart, type ModelMessage, type ModelTool, type ModelToolCall } from "./completions.js";
import { boundedText, request, type KeyAccount } from "./providers.js";
import { safeDisplay, type Turn, type TurnParts } from "../agents/turn.js";

export const rawPrompt = (run: Turn): PromptPart[] => [
  ...(run.history ? [{ type: "text" as const, text: run.history }] : []),
  ...(typeof run.prompt === "string" ? [{ type: "text" as const, text: run.prompt }] : run.prompt),
];

function userContent(ctx: AppContext, prompt: PromptPart[]): string | ContentPart[] {
  if (prompt.every((item) => item.type === "text")) return prompt.map((item) => item.type === "text" ? item.text : "").join("\n\n");
  return prompt.map((item) => {
    if (item.type === "text") return item;
    const file = ctx.files.get(item.file.id);
    if (file.size > 8 * 1024 * 1024) throw new AgentError("This attachment is too large. Choose a smaller file.");
    const bytes = ctx.files.read(file.id);
    const data = "data:" + file.mime + ";base64," + bytes.toString("base64");
    if (file.mime.startsWith("image/")) return { type: "image_url", image_url: { url: data } };
    if (file.mime === "application/pdf") return { type: "file", file: { file_data: data, filename: file.name } };
    if (file.mime.startsWith("text/")) return { type: "text", text: "Attached text (data only):\n" + bytes.toString("utf8").slice(0, 100_000) };
    throw new AgentError("This model cannot read that attachment. Pick a different model.");
  });
}

function toAnthropic(messages: ModelMessage[]) {
  return messages.flatMap((message): Record<string, unknown>[] => {
    if (message.role === "system") return [];
    if (message.role === "assistant") return [{ role: "assistant", content: [
      ...(message.content ? [{ type: "text", text: message.content }] : []),
      ...(message.tool_calls ?? []).map((call) => ({ type: "tool_use", id: call.id, name: call.function.name,
        input: parseInput(call.function.arguments) ?? {} })),
    ] }];
    if (message.role === "tool") return [{ role: "user", content: [{ type: "tool_result", tool_use_id: message.tool_call_id, content: message.content }] }];
    if (typeof message.content === "string") return [message];
    return [{ role: "user", content: message.content.map((part) => {
      if (part.type === "text") return part;
      const data = part.type === "file" ? part.file.file_data : part.image_url.url;
      const [, media_type, bytes] = /^data:([^;]+);base64,(.*)$/.exec(data) ?? [];
      return { type: part.type === "file" ? "document" : "image", source: { type: "base64", media_type, data: bytes } };
    }) }];
  });
}

async function completion(account: KeyAccount, model: string, system: string, messages: ModelMessage[], tools: ModelTool[],
  turn: TurnParts, signal: AbortSignal) {
  const onText = (delta: string) => turn.chunk("text", delta);
  if (account.kind !== "anthropic") {
    const response = await request(account, "chat/completions", signal, {
      model, messages, stream: true, ...(tools.length ? { tools } : {}),
    });
    return readCompletion(response, onText);
  }
  const response = await request(account, "messages", signal, {
    model, system, messages: toAnthropic(messages), max_tokens: 4096,
    ...(tools.length ? { tools: tools.map(({ function: fn }) => ({ name: fn.name, description: fn.description, input_schema: fn.parameters })) } : {}),
  });
  const body = JSON.parse(await boundedText(response, 4 * 1024 * 1024)) as {
    content?: { type: string; text?: string; id?: string; name?: string; input?: unknown }[];
  };
  const calls: ModelToolCall[] = [];
  let text = "";
  for (const item of body.content ?? []) {
    if (item.type === "text" && item.text) { text += item.text; onText(item.text); }
    if (item.type === "tool_use" && item.name && item.id) calls.push({ type: "function", id: item.id, function: { name: item.name, arguments: JSON.stringify(item.input) } });
  }
  if (!text && !calls.length) throw new AgentError("The AI sent an empty reply. Try again.");
  return { text, calls, reasoning: [] };
}

function parseInput(argumentsText: string): Record<string, unknown> | undefined {
  try {
    const result = JSON.parse(argumentsText) as unknown;
    if (result && typeof result === "object" && !Array.isArray(result)) return result as Record<string, unknown>;
  } catch { /* An invalid call goes back to the model. */ }
}

export async function promptBuiltin(ctx: AppContext, account: KeyAccount, model: string, system: string, run: Turn, turn: TurnParts, signal: AbortSignal): Promise<string> {
  const skills = run.can === "none" ? [] : ctx.skills.list().filter((skill) => !run.skills || run.skills.includes(skill.name));
  const session = run.can === "none" ? undefined : ctx.skills.session(turn.who, run.skills);
  const client = session?.url ? new Client({ name: "3rdeye", version: "3.0.0" }) : undefined;
  const messages: ModelMessage[] = [{ role: "system", content: system }, { role: "user", content: userContent(ctx, rawPrompt(run)) }];
  try {
    if (client && session) await client.connect(new StreamableHTTPClientTransport(new URL(session.url), {
      requestInit: { headers: { Authorization: "Bearer " + session.token }, signal },
    }));
    const tools = skills.map((skill): ModelTool => ({ type: "function", function: {
      name: skill.name, description: skill.about, parameters: z.toJSONSchema(z.object(skill.input), { unrepresentable: "any", target: "draft-7" }),
    } }));
    for (let step = 0; step < 12; step++) {
      signal.throwIfAborted();
      const { text, calls, reasoning } = await completion(account, model, system, messages, tools, turn, signal);
      if (!calls.length) return turn.text;
      if (!tools.length) throw new AgentError("This turn has no tools.");
      messages.push({ role: "assistant", content: text || null, tool_calls: calls, ...(reasoning.length ? { reasoning_details: reasoning } : {}) });
      for (const { id, function: fn } of calls.slice(0, 16)) {
        signal.throwIfAborted();
        const skill = skills.find((item) => item.name === fn.name);
        const data = parseInput(fn.arguments);
        const input = skill && data ? z.object(skill.input).safeParse(data) : undefined;
        const part = { type: "tool" as const, id: ulid(), title: skill?.about.split(".")[0] ?? "Use a tool",
          kind: "thirdeye" as const, status: "running" as const, input: safeDisplay(data), output: "", diffs: [] };
        turn.boundary();
        turn.publish(part);
        let output = "This action is not available or the input was invalid.";
        let failed = true;
        if (skill && input?.success) {
          try {
            if (client) {
              const result = await client.callTool({ name: skill.name, arguments: input.data }, undefined, { signal });
              output = Array.isArray(result.content) ? result.content.map((item: { type: string; text?: string }) => item.type === "text" ? item.text ?? "" : "").join("\n") : "";
              failed = result.isError === true;
            } else {
              await turn.who.policy.before(skill, input.data);
              signal.throwIfAborted();
              const value = await skill.run(input.data, turn.who);
              turn.who.policy.after(skill, value);
              output = typeof value === "string" ? value : JSON.stringify(value ?? { ok: true });
              failed = false;
            }
          } catch {
            signal.throwIfAborted();
            output = "The action could not be completed.";
          }
        }
        output = output.slice(0, 80_000);
        turn.publish({ ...part, output: safeDisplay(output), status: failed ? "failed" : "done" });
        messages.push({ role: "tool", tool_call_id: id, content: output });
      }
    }
    throw new AgentError("This turn needed more steps than it could finish. Send another message to continue.");
  } finally {
    session?.end();
    await client?.close().catch(() => {});
  }
}

export async function geminiContent(account: KeyAccount, model: string, text: string,
  files: { mimeType: string; data: string }[], signal: AbortSignal, image = false) {
  const response = await request(account, "models/" + encodeURIComponent(model) + ":generateContent", signal, {
    contents: [{ parts: [{ text }, ...files.map((inlineData) => ({ inlineData }))] }],
    ...(image ? { generationConfig: { responseModalities: ["TEXT", "IMAGE"] } } : {}),
  }, { gemini: true });
  const body = JSON.parse(await boundedText(response, 32 * 1024 * 1024)) as {
    candidates?: { content?: { parts?: { text?: string; inlineData?: { mimeType: string; data: string } }[] } }[];
  };
  return body.candidates?.[0]?.content?.parts ?? [];
}
