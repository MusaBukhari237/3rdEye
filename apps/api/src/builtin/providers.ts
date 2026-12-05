import type { ConnectionKind, Model } from "@thirdeye/contract/agents";
import { AgentError } from "../context.js";
import { usageLimit, UsageLimitError } from "../agents/errors.js";

const endpoints = {
  anthropic: "https://api.anthropic.com/v1",
  openai: "https://api.openai.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
  ollama: "http://127.0.0.1:11434/v1",
  custom: "",
} as const;
export type KeyKind = keyof typeof endpoints;
export type KeyAccount = { id: string; kind: KeyKind; base_url: string; key?: string };

export function isKeyKind(kind: ConnectionKind): kind is KeyKind { return Object.hasOwn(endpoints, kind); }

export function apiBaseUrl(value: string): string {
  const url = URL.parse(value);
  if (!url || !/^https?:\/\//i.test(value) || /[\\\s?#]/.test(value) || url.username || url.password) {
    throw new AgentError("Enter an HTTP or HTTPS address without a password, query or fragment.");
  }
  const base = url.href.replace(/\/+$/, "");
  return url.pathname === "/" ? base + "/v1" : base;
}

export async function boundedText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.length;
      if (size > maxBytes) throw new AgentError("The AI sent too much data.");
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function retryAfter(value: string | null): Date | undefined {
  if (!value) return;
  const time = Number(value);
  if (Number.isFinite(time) && time >= 0) return new Date(Date.now() + time * 1000);
  const parsed = Date.parse(value);
  return parsed > Date.now() ? new Date(parsed) : undefined;
}

export async function request(account: KeyAccount, endpoint: string, signal: AbortSignal, body?: unknown, options?: { gemini?: boolean }): Promise<Response> {
  const base = options?.gemini ? "https://generativelanguage.googleapis.com/v1beta" : account.base_url || endpoints[account.kind];
  if (!base || (!account.key && account.kind !== "ollama" && account.kind !== "custom")) throw new AgentError("Connect this account in Settings first.");
  const headers = new Headers({ accept: "text/event-stream, application/json" });
  if (account.key) {
    if (account.kind === "anthropic") {
      headers.set("x-api-key", account.key);
      headers.set("anthropic-version", "2023-06-01");
    } else if (options?.gemini) headers.set("x-goog-api-key", account.key);
    else headers.set("authorization", "Bearer " + account.key);
  }
  const multipart = body instanceof FormData;
  if (body !== undefined && !multipart) headers.set("content-type", "application/json");
  let response: Response;
  try {
    response = await fetch(base + "/" + endpoint, {
      signal, headers, redirect: "error", method: body === undefined ? "GET" : "POST",
      body: body === undefined ? undefined : multipart ? body : JSON.stringify(body),
    });
  } catch {
    signal.throwIfAborted();
    throw new AgentError("Could not reach this AI account. Check its address and try again.");
  }
  if (response.ok) return response;
  if (response.status === 429) {
    const reset = retryAfter(response.headers.get("retry-after"));
    if (reset) { await response.body?.cancel().catch(() => {}); throw new UsageLimitError(reset); }
    const detail = await boundedText(response, 8_000).catch(() => "");
    throw usageLimit("429 " + detail) ?? new UsageLimitError();
  }
  await response.body?.cancel().catch(() => {});
  if (response.status === 401 || response.status === 403) throw new AgentError("The key was rejected or cannot use this model. Check it in Settings.");
  throw new AgentError("The AI rejected the request (HTTP " + response.status + "). Try another model.");
}

export async function catalog(account: KeyAccount, signal: AbortSignal): Promise<Model[]> {
  if (account.kind === "openrouter") {
    const check = await request(account, "key", signal);
    await check.body?.cancel();
  }
  const response = await request(account, "models", signal);
  const { data } = JSON.parse(await boundedText(response, 3 * 1024 * 1024)) as { data?: unknown[] };
  if (Array.isArray(data) && account.kind === "openrouter") {
    try {
      const response = await request(account, "models?output_modalities=transcription", signal);
      const audio = JSON.parse(await boundedText(response, 2 * 1024 * 1024)) as { data?: unknown[] };
      if (Array.isArray(audio.data)) data.unshift(...audio.data.slice(0, 100));
    } catch { signal.throwIfAborted(); }
  }
  if (!Array.isArray(data)) throw new AgentError("The account did not send a model list.");
  const seen = new Set<string>();
  return data.slice(0, 4000).flatMap((value): Model[] => {
    if (!value || typeof value !== "object" || !("id" in value) || typeof value.id !== "string" || !/^[^\s\p{Cc}]{1,256}$/u.test(value.id)) return [];
    const entry = value as { id: string; name?: unknown; architecture?: { input_modalities?: string[]; output_modalities?: string[] }; pricing?: { prompt?: string; completion?: string } };
    const model = entry.id.replace(/^models\//, "");
    if (seen.has(model)) return [];
    seen.add(model);
    const inputs = entry.architecture?.input_modalities ?? [];
    const outputs = entry.architecture?.output_modalities ?? [];
    const chatGemini = account.kind === "gemini" && /^gemini[-.].*(?:flash|pro)/i.test(model) && !/image|tts|live|embedding|computer-use/i.test(model);
    const caps = {
      image: inputs.includes("image") || /claude-|^gemini-|^gpt-(?:4o|4\.1|[56])|vision|llava/i.test(model),
      audio: chatGemini || (account.kind === "openai" && /whisper|transcribe/i.test(model)) ||
        (account.kind === "openrouter" && outputs.includes("transcription")),
      video: chatGemini,
      draws: outputs.includes("image") || /gpt-image|^imagen|dall-e|gemini.*image/i.test(model),
      acts: true,
    };
    const free = account.kind === "ollama" || /:free$/.test(model) || (entry.pricing?.prompt === "0" && entry.pricing.completion === "0");
    return [{ id: account.id + "/" + model, name: typeof entry.name === "string" ? entry.name.slice(0, 160) : model,
      connection_id: account.id, kind: account.kind, blurb: "", efforts: [], default_effort: "", caps, free, starred: false }];
  });
}
