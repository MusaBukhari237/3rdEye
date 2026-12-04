import { errorMessage } from "../errors.js";
import type { ModelRef, MessageWithParts, OpencodeApi, PromptInput, PromptPartInput } from "./api.js";
import type { EventHub } from "./events.js";

/** After this many automatic retries (rate limits, overloads) give up so the fallback model can try. */
export const MAX_MODEL_RETRIES = 3;
/** A retry further away than this is not worth waiting for: a used-up free limit can be hours away. */
export const MAX_RETRY_WAIT_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 15 * 60_000;

export class PromptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PromptError";
  }
}

/** `provider/model`, split on the first slash (model ids may contain more). */
export function parseModel(value: string): ModelRef {
  const slash = value.indexOf("/");
  if (slash <= 0 || slash === value.length - 1) {
    throw new PromptError(`Model must look like "provider/model", got ${JSON.stringify(value)}`);
  }
  return { providerID: value.slice(0, slash), modelID: value.slice(slash + 1) };
}

/** The answer text of a reply (reasoning, tool calls and OpenCode's synthetic notes excluded). */
export function replyText(message: MessageWithParts): string {
  return message.parts
    .flatMap((part) => (part.type === "text" && !part.synthetic && !part.ignored ? [part.text] : []))
    .join("\n\n")
    .trim();
}

function describeWait(ms: number): string {
  const minutes = Math.ceil(ms / 60_000);
  return minutes < 90 ? `${minutes} minutes` : `${Math.round(minutes / 60)} hours`;
}

export interface RunPromptOptions {
  api: OpencodeApi;
  events: EventHub;
  sessionID: string;
  agent: string;
  model: string;
  parts: PromptPartInput[];
  tools?: PromptInput["tools"];
  variant?: PromptInput["variant"];
  system?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** Send a prompt and wait for the reply. Throws PromptError when the model did not answer. */
export async function runPrompt(options: RunPromptOptions): Promise<MessageWithParts> {
  const { api, events, sessionID } = options;
  const model = parseModel(options.model);
  const turn = events.beginTurn(sessionID, options.agent);
  const controller = new AbortController();
  let gaveUp: string | null = null;

  const giveUp = (reason: string) => {
    if (gaveUp) return;
    gaveUp = reason;
    // Ask OpenCode to stop; if even that fails, stop waiting for the reply.
    api.abort(sessionID).catch(() => controller.abort());
  };
  const stop = () => {
    giveUp("The request was stopped");
    controller.abort();
  };
  options.signal?.addEventListener("abort", stop, { once: true });
  if (options.signal?.aborted) stop();
  turn.onRetry = (attempt, message, next) => {
    const wait = next === undefined ? 0 : next - Date.now();
    if (wait > MAX_RETRY_WAIT_MS) return giveUp(`${message} (available again in about ${describeWait(wait)})`);
    if (attempt >= MAX_MODEL_RETRIES) giveUp(`${message} (gave up after ${attempt} retries)`);
  };
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timer = setTimeout(() => {
    giveUp(`No reply after ${Math.round(timeoutMs / 60_000)} minutes`);
    setTimeout(() => controller.abort(), 10_000).unref();
  }, timeoutMs);

  try {
    let reply: MessageWithParts;
    try {
      reply = await api.prompt(
        sessionID,
        {
          agent: options.agent,
          model,
          parts: options.parts,
          variant: options.variant,
          system: [
            options.system,
            "Use the Memory tools for vault content. Leave files with .sync-conflict- in the name for the owner to reconcile.",
          ].filter(Boolean).join("\n"),
          ...(options.tools ? { tools: options.tools } : {}),
        },
        controller.signal,
      );
    } catch (error) {
      // OpenCode answers some failures with a bare "server error"; the event stream has the reason.
      await turn.waitIdle(2_000);
      throw new PromptError(gaveUp ?? turn.errors[0] ?? errorMessage(error));
    }
    for (const part of reply.parts) events.noteToolResult(sessionID, part);
    await turn.waitIdle(3_000); // let the last text deltas reach the browser before "done"
    const failed = reply.info.role === "assistant" ? reply.info.error : undefined;
    if (failed || gaveUp) {
      const detail = (failed?.data as { message?: string } | undefined)?.message ?? failed?.name;
      throw new PromptError(gaveUp ?? detail ?? "The model returned an error");
    }
    return reply;
  } finally {
    options.signal?.removeEventListener("abort", stop);
    clearTimeout(timer);
    turn.end();
  }
}
