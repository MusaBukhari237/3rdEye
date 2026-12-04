// Accounts and model choices, derived from GET /providers.
import type { ProviderInfo, ProvidersResponse } from "@thirdeye/contract";

export const MODEL_ROLES = [
  { key: "models.brain", label: "Brain" },
  { key: "models.hq", label: "HQ" },
  { key: "models.library", label: "Library" },
  { key: "models.heartbeat", label: "Heartbeat" },
  { key: "models.media", label: "Media" },
  { key: "models.fallback", label: "Fallback" },
] as const;

/** Shown first on the Accounts list. */
export const FEATURED: { id: string; name: string; hint: string }[] = [
  { id: "openai", name: "OpenAI", hint: "ChatGPT login" },
  { id: "google", name: "Google", hint: "Google / Antigravity" },
  { id: "openrouter", name: "OpenRouter", hint: "API key" },
];

export interface Account {
  id: string;
  name: string;
  connected: boolean;
  hint?: string;
  /** Set for providers that live at an address the person types, such as Ollama. */
  baseUrl?: string;
  asksAddress: boolean;
  methods: { type: "oauth" | "api"; label: string }[];
}

/** Settings store models as "provider/model", the OpenCode form. */
export function modelGroups(providers: ProviderInfo[]) {
  return providers
    .filter((p) => p.connected && p.models.length > 0)
    .map((p) => ({
      id: p.id,
      name: p.name,
      models: p.models.map((m) => ({ value: `${p.id}/${m.id}`, name: m.name || m.id })),
    }));
}

/** The built-in agents use API keys and addresses only. */
const BUILTIN_HINTS: Record<string, string> = {
  openai: "API key",
  openrouter: "API key, many models",
  google: "API key",
  ollama: "On your own machine, no key",
  custom: "Any address that speaks the OpenAI format",
};

export function accounts({ providers, auth_methods, runtime }: ProvidersResponse): Account[] {
  const builtin = runtime === "builtin";
  const byId = new Map(providers.map((p) => [p.id, p]));
  const ids = new Set([...FEATURED.map((f) => f.id), ...providers.map((p) => p.id), ...Object.keys(auth_methods)]);
  return [...ids].map((id) => {
    const provider = byId.get(id);
    const featured = FEATURED.find((f) => f.id === id);
    const methods = auth_methods[id];
    return {
      id,
      name: provider?.name ?? featured?.name ?? id,
      connected: provider?.connected ?? false,
      hint: builtin ? BUILTIN_HINTS[id] : featured?.hint,
      baseUrl: provider?.base_url,
      asksAddress: builtin && (id === "ollama" || id === "custom"),
      // A provider with no listed method takes a plain API key.
      methods: methods?.length ? methods : [{ type: "api" as const, label: "API key" }],
    };
  });
}
