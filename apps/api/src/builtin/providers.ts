import type { ProviderKeyInput } from "@thirdeye/contract";
import type { Db } from "../db/index.js";
import { OpencodeError, type RawProvider } from "../opencode/api.js";
import type { SecretStore } from "../secrets.js";

const PROVIDERS = {
  openai: { name: "OpenAI", url: "https://api.openai.com/v1" },
  openrouter: { name: "OpenRouter", url: "https://openrouter.ai/api/v1" },
  google: { name: "Google Gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai" },
  ollama: { name: "Ollama", url: "http://127.0.0.1:11434/v1" },
  custom: { name: "Custom (OpenAI compatible)", url: "" },
};
type ProviderId = keyof typeof PROVIDERS;
type ProviderRow = { base_url: string | null; credential: string | null };
type CatalogEntry = { provider: RawProvider; connected: boolean };
const MODEL_CACHE_MS = 30_000;
const MAX_MODEL_LIST = 3 * 1024 * 1024;

function providerId(id: string): ProviderId {
  if (!Object.hasOwn(PROVIDERS, id)) throw new OpencodeError(400, "Unknown built-in provider");
  return id as ProviderId;
}

export function normalizeBaseUrl(value: string): string {
  const url = URL.parse(value);
  if (!url || !/^(?:http|https):\/\//i.test(value) || /[\\\s?#]/.test(value) ||
      !["https:", "http:"].includes(url.protocol) || url.username || url.password) {
    throw new OpencodeError(400, "Enter an HTTP or HTTPS provider base URL without credentials, a query or a fragment");
  }
  return url.href.replace(/\/+$/, "");
}

/** People type "localhost:11434" the way Ollama prints it; the OpenAI-compatible API lives under /v1. */
export function apiBaseUrl(value: string): string {
  const base = normalizeBaseUrl(value);
  return new URL(base).pathname === "/" ? `${base}/v1` : base;
}

const NOT_CHAT = /embed|whisper|tts|audio|realtime|image|dall-e|moderation|rerank|transcribe|imagen|veo|aqa/i;
/** Sensible everyday models, best first. Anything else that can chat is the last resort. */
const PREFERRED: Record<ProviderId, RegExp[]> = {
  openai: [/^gpt-[\d.]+-terra$/, /^gpt-[\d.]+-luna$/, /^gpt-[\d.]+-mini$/, /^gpt-[\d.]+$/, /^gpt-/],
  openrouter: [/^openai\/gpt-[\d.]+-luna$/, /^openrouter\/auto$/],
  google: [/gemini-[\d.]+-flash$/, /gemini-[\d.]+-flash-lite$/, /gemini/],
  ollama: [],
  custom: [],
};

export function pickModel(provider: string, models: string[]): string | undefined {
  const chat = models.filter((model) => !NOT_CHAT.test(model));
  for (const pattern of PREFERRED[providerId(provider)]) {
    // The highest version of the family.
    const found = chat.filter((model) => pattern.test(model)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
    if (found) return found;
  }
  return chat[0];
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
      if (size > maxBytes) throw new OpencodeError(502, "The provider response exceeded the size limit");
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export class BuiltinProviders {
  private readonly cache = new Map<ProviderId, { expires: number; task: Promise<CatalogEntry> }>();

  constructor(private readonly db: Db, private readonly secrets: SecretStore, private readonly fetcher = fetch) {}

  private row(id: ProviderId): ProviderRow | undefined {
    return this.db.prepare("SELECT base_url, credential FROM builtin_providers WHERE id = ?").get(id) as ProviderRow | undefined;
  }

  configure(provider: string, input: ProviderKeyInput): void {
    const id = providerId(provider);
    const acceptsUrl = id === "ollama" || id === "custom";
    if (input.base_url !== undefined && !acceptsUrl) throw new OpencodeError(400, "Only Ollama and the custom provider accept a base URL");
    if (!acceptsUrl && !input.key) throw new OpencodeError(400, "Enter an API key for this provider");
    this.db.transaction(() => {
      const previous = this.row(id);
      const base_url = input.base_url === undefined ? previous?.base_url ?? null : apiBaseUrl(input.base_url);
      if (id === "custom" && !base_url) throw new OpencodeError(400, "Enter the custom provider's base URL");
      // Credentials belong to an endpoint. A URL change requires an explicit key to send one there.
      const sameEndpoint = (previous?.base_url ?? PROVIDERS[id].url) === (base_url ?? PROVIDERS[id].url);
      const credential = input.key ? this.secrets.seal(input.key, `provider:${id}`) : sameEndpoint ? previous?.credential ?? null : null;
      this.db.prepare(`INSERT INTO builtin_providers (id,base_url,credential) VALUES (?,?,?)
        ON CONFLICT (id) DO UPDATE SET base_url=excluded.base_url, credential=excluded.credential`).run(id, base_url, credential);
    }).immediate();
    this.cache.delete(id);
  }

  remove(provider: string): void {
    const id = providerId(provider);
    this.db.prepare("DELETE FROM builtin_providers WHERE id = ?").run(id);
    this.cache.delete(id);
  }

  clearCache(): void {
    this.cache.clear();
  }

  methods() {
    return Object.fromEntries(Object.entries(PROVIDERS).map(([id, provider]) => [
      id, [{ type: "api" as const, label: id === "ollama" || id === "custom" ? `${provider.name} connection` : "API key" }],
    ]));
  }

  /** True when at least one provider could answer. */
  async ready(): Promise<boolean> {
    if (this.db.prepare("SELECT 1 FROM builtin_providers LIMIT 1").get()) return true;
    return (await this.catalog("ollama")).connected;
  }

  async list() {
    const results = await Promise.all((Object.keys(PROVIDERS) as ProviderId[]).map((id) => this.catalog(id)));
    return { all: results.map(({ provider }) => provider), connected: results.filter(({ connected }) => connected).map(({ provider }) => provider.id) };
  }

  private catalog(id: ProviderId): Promise<CatalogEntry> {
    const now = Date.now();
    const entry = this.cache.get(id);
    if (entry && entry.expires > now) return entry.task;
    const task = this.loadCatalog(id);
    this.cache.set(id, { expires: now + MODEL_CACHE_MS, task });
    return task;
  }

  private async loadCatalog(id: ProviderId): Promise<CatalogEntry> {
    const row = this.row(id);
    const provider: RawProvider = { id, name: PROVIDERS[id].name, models: Object.create(null) as RawProvider["models"] };
    if (id === "ollama" || id === "custom") provider.base_url = row?.base_url ?? (PROVIDERS[id].url || undefined);
    try {
      const response = await this.request(id, "models", AbortSignal.timeout(4_000));
      const body = JSON.parse(await boundedText(response, MAX_MODEL_LIST)) as { data?: unknown };
      if (!Array.isArray(body.data)) return { provider, connected: false };
      for (const model of body.data.slice(0, 4000)) {
        if (typeof model?.id !== "string" || !/^[^\s\p{Cc}]{1,256}$/u.test(model.id)) continue;
        provider.models[model.id] = { id: model.id, name: typeof model.name === "string" ? model.name.slice(0, 160) : model.id };
      }
      return { provider, connected: true };
    } catch {
      return { provider, connected: false };
    }
  }

  async request(provider: string, endpoint: "models" | "chat/completions", signal: AbortSignal, body?: unknown): Promise<Response> {
    const id = providerId(provider);
    const row = this.row(id);
    const base = row?.base_url || PROVIDERS[id].url;
    if (!base || (!row?.credential && id !== "ollama" && id !== "custom")) {
      throw new OpencodeError(400, `Connect ${PROVIDERS[id].name} in Accounts first`);
    }
    let key: string | undefined;
    try {
      if (row?.credential) key = this.secrets.open(row.credential, `provider:${id}`);
    } catch {
      throw new OpencodeError(400, "Could not decrypt the provider key. Restore the original secrets key or reconnect the provider.");
    }
    let response: Response;
    try {
      response = await this.fetcher(`${base}/${endpoint}`, {
        method: body === undefined ? "GET" : "POST", signal, redirect: "error",
        headers: {
          accept: body === undefined ? "application/json" : "text/event-stream, application/json",
          ...(key ? { authorization: `Bearer ${key}` } : {}),
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      signal.throwIfAborted();
      throw new OpencodeError(502, `Could not connect to ${PROVIDERS[id].name}`);
    }
    if (response.ok) return response;
    await response.body?.cancel().catch(() => {});
    if (response.status === 401 || response.status === 403) {
      throw new OpencodeError(response.status, `${PROVIDERS[id].name} rejected the API key or access to this model`);
    }
    if (response.status === 429) throw new OpencodeError(429, `${PROVIDERS[id].name} is rate-limiting requests`);
    throw new OpencodeError(response.status, `${PROVIDERS[id].name} rejected the request (HTTP ${response.status})`);
  }
}
