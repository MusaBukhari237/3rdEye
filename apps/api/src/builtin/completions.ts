import { ulid } from "ulid";
import { OpencodeError } from "../opencode/api.js";
import { boundedText } from "./providers.js";

export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } }
  | { type: "file"; file: { file_data: string; filename: string } };
export interface ModelTool {
  type: "function";
  function: { name: string; description?: string; parameters: object };
}
export interface ModelToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
  extra_content?: unknown;
}
export type ModelMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string | ContentPart[] }
  | { role: "assistant"; content: string | null; tool_calls?: ModelToolCall[]; reasoning_details?: unknown[] }
  | { role: "tool"; tool_call_id: string; content: string };

const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const MAX_TEXT = 160_000;
const MAX_CALLS = 16;
const MAX_ARGUMENTS = 200_000;

interface ToolDelta {
  index?: unknown;
  id?: unknown;
  function?: { name?: unknown; arguments?: unknown };
  extra_content?: unknown;
}

interface CompletionDelta {
  content?: unknown;
  tool_calls?: ToolDelta[];
  reasoning_details?: unknown[];
}

interface CompletionFrame {
  choices?: { delta?: CompletionDelta; message?: CompletionDelta; finish_reason?: unknown }[];
  error?: unknown;
}

function completionFrame(json: string): CompletionFrame {
  try {
    const value = JSON.parse(json) as CompletionFrame;
    if (value && typeof value === "object") return value;
  } catch {
    // Provider data can contain secrets. Never show or log invalid response content.
  }
  throw new OpencodeError(502, "The provider sent an invalid completion");
}

async function* eventData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const fields: string[] = [];
  let bytes = 0;
  let pending = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (value) bytes += value.length;
      if (bytes > MAX_RESPONSE_BYTES) throw new OpencodeError(502, "The provider stream exceeded the size limit");
      pending += decoder.decode(value, { stream: !done });
      if (done) pending += "\n\n";
      let newline: number;
      while ((newline = pending.indexOf("\n")) >= 0) {
        const line = pending.slice(0, newline).replace(/\r$/, "");
        pending = pending.slice(newline + 1);
        if (line.startsWith("data:")) fields.push(line.slice(5).replace(/^ /, ""));
        if (!line && fields.length) yield fields.splice(0).join("\n");
      }
      if (done) return;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function readCompletion(response: Response, onText: (delta: string) => void): Promise<{
  text: string; calls: ModelToolCall[]; reasoning: unknown[];
}> {
  let text = "";
  let finish: unknown;
  let ended = false;
  const calls = new Map<number, ModelToolCall>();
  const reasoning: unknown[] = [];

  const accept = (chunk: CompletionFrame) => {
    if (chunk.error) throw new OpencodeError(502, "The provider reported an error while generating the reply");
    const choice = Array.isArray(chunk.choices) ? chunk.choices[0] : undefined;
    if (!choice) return;
    const delta = choice.delta ?? choice.message;
    if (choice.finish_reason) finish = choice.finish_reason;
    if (typeof delta?.content === "string" && delta.content) {
      text += delta.content;
      if (text.length > MAX_TEXT) throw new OpencodeError(502, "The provider's reply exceeded the text limit");
      onText(delta.content);
    }
    if (Array.isArray(delta?.reasoning_details)) reasoning.push(...delta.reasoning_details.slice(0, 100 - reasoning.length));
    if (!Array.isArray(delta?.tool_calls)) return;
    for (const [position, item] of delta.tool_calls.entries()) {
      if (!item || typeof item !== "object") throw new OpencodeError(502, "The provider sent an invalid tool call");
      const index = typeof item.index === "number" ? item.index : position;
      if (!Number.isInteger(index) || index < 0 || index >= MAX_CALLS) throw new OpencodeError(502, "The provider exceeded the tool-call limit");
      const call = calls.get(index) ?? { id: "", type: "function", function: { name: "", arguments: "" } };
      if (typeof item.id === "string" && call.id !== item.id) call.id += item.id;
      if (typeof item.function?.name === "string" && call.function.name !== item.function.name) call.function.name += item.function.name;
      if (typeof item.function?.arguments === "string") call.function.arguments += item.function.arguments;
      else if (item.function?.arguments && typeof item.function.arguments === "object") {
        call.function.arguments += JSON.stringify(item.function.arguments);
      }
      if (item.extra_content !== undefined) call.extra_content = item.extra_content;
      if (call.id.length > 128 || call.function.name.length > 64 || call.function.arguments.length > MAX_ARGUMENTS) {
        throw new OpencodeError(502, "The provider sent an oversized tool call");
      }
      calls.set(index, call);
    }
  };

  if (response.headers.get("content-type")?.includes("application/json")) {
    accept(completionFrame(await boundedText(response, MAX_RESPONSE_BYTES)));
    ended = true;
  } else if (response.body) {
    for await (const event of eventData(response.body)) {
      if (event.trim() === "[DONE]") {
        ended = true;
        break;
      }
      accept(completionFrame(event));
    }
  }
  if (!ended && !finish) throw new OpencodeError(502, "The provider stream ended early");
  if (finish === "length") throw new OpencodeError(502, "The provider truncated the reply");
  if (finish === "content_filter" || finish === "error") throw new OpencodeError(502, "The provider did not complete the reply");
  const seen = new Set<string>();
  const ordered = [...calls.entries()].sort(([a], [b]) => a - b).map(([, call]) => {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(call.id) || seen.has(call.id)) call.id = `call_${ulid()}`;
    seen.add(call.id);
    return call;
  });
  if (!ordered.length && !text.trim()) throw new OpencodeError(502, "The provider returned an empty reply");
  return { text, calls: ordered, reasoning };
}
