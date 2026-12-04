import type { OAuthStart, ProviderInfo, ProviderKeyInput, ProvidersResponse } from "@thirdeye/contract";
import { pickModel } from "../builtin/providers.js";
import type { Db } from "../db/index.js";
import { errorMessage, HttpError } from "../errors.js";
import type { Logger } from "../log.js";
import { getSettings, saveSettings } from "../repo/settings.js";
import { OpencodeError, type OpencodeApi, type RawProvider } from "./api.js";

/** Shown near the top of the Accounts list even before they are connected. */
const COMMON = ["openai", "google", "openrouter", "anthropic"];

export class ProviderService {
  private readonly finishing = new Map<string, Promise<void>>();
  private refreshTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly deps: { api: OpencodeApi; logger: Logger; db?: Db; refreshRetryMs?: number },
  ) {}

  /** Every provider OpenCode knows. Models are listed only for connected ones (there are 300+ providers). */
  async list(): Promise<ProvidersResponse> {
    const { api } = this.deps;
    const [{ all, connected }, configured, methods] = await Promise.all([
      api.listProviders(),
      api.configProviders(),
      api.authMethods(),
    ]);
    const connectedIds = new Set(connected);
    const usable = new Map(configured.map((p) => [p.id, p]));
    const byId = new Map<string, RawProvider>([...all, ...configured].map((p) => [p.id, p]));

    const providers: ProviderInfo[] = [...byId.values()].map((provider) => {
      const isConnected = connectedIds.has(provider.id);
      const models = isConnected ? (usable.get(provider.id) ?? provider).models : {};
      return {
        id: provider.id,
        name: provider.name,
        connected: isConnected,
        ...(provider.base_url ? { base_url: provider.base_url } : {}),
        models: Object.entries(models)
          .map(([id, model]) => ({ id, name: model.name || id }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      };
    });
    const rank = (p: ProviderInfo) => {
      if (p.connected) return 0;
      const common = COMMON.indexOf(p.id);
      if (common >= 0) return 1 + common;
      return methods[p.id] ? 10 : 11;
    };
    providers.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));

    const auth_methods: ProvidersResponse["auth_methods"] = {};
    for (const provider of providers) {
      // The position in this list is the `method` number used to start a sign-in: keep OpenCode's order.
      auth_methods[provider.id] = methods[provider.id]?.map(({ type, label }) => ({ type, label })) ?? [
        { type: "api", label: "API key" },
      ];
    }
    return { providers, auth_methods, ...(api.runtime ? { runtime: api.runtime } : {}) };
  }

  async startOAuth(providerID: string, method: number): Promise<OAuthStart> {
    const result = await this.call(() => this.deps.api.oauthAuthorize(providerID, method));
    if (!result?.url && !result?.instructions) {
      throw new HttpError(400, "This sign-in method does not use a browser login");
    }
    return { url: result.url, method: result.method, instructions: result.instructions };
  }

  /**
   * Complete a sign-in. For `auto` logins OpenCode polls until the person approves, so a second
   * request while one is waiting (e.g. after a proxy timeout) joins it instead of starting another.
   */
  finishOAuth(providerID: string, method: number, code?: string): Promise<void> {
    const key = `${providerID}:${method}:${code ?? ""}`;
    let pending = this.finishing.get(key);
    if (!pending) {
      pending = this.call(() => this.deps.api.oauthCallback(providerID, method, code))
        .then(() => this.refresh())
        .finally(() => this.finishing.delete(key));
      this.finishing.set(key, pending);
    }
    return pending;
  }

  async setKey(providerID: string, input: ProviderKeyInput): Promise<void> {
    const { api } = this.deps;
    if (api.configureProvider) {
      await this.call(() => api.configureProvider!(providerID, input));
      return this.adoptModels(providerID);
    }
    if (input.base_url !== undefined) throw new HttpError(400, "Provider base URLs are configured in OpenCode");
    if (!input.key) throw new HttpError(400, "Enter an API key");
    await this.call(() => api.setApiKey(providerID, input.key!));
    await this.refresh();
  }

  /**
   * The default models belong to one provider. When a person connects another one, every agent whose
   * provider is not connected moves to a model of the new one, so the app works without further setup.
   */
  private async adoptModels(providerID: string): Promise<void> {
    const { providers } = await this.list();
    const added = providers.find((p) => p.id === providerID);
    if (!added?.connected) throw new HttpError(400, `${added?.name ?? "The provider"} did not accept that. Check the key or the address.`);
    const { db } = this.deps;
    if (!db) return;
    const connected = new Set(providers.filter((p) => p.connected).map((p) => p.id));
    const model = pickModel(providerID, added.models.map((m) => m.id));
    if (!model) return;
    const settings = getSettings(db);
    const patch = Object.fromEntries(
      (["models.brain", "models.hq", "models.library", "models.heartbeat", "models.fallback"] as const)
        .filter((role) => !connected.has(settings[role].split("/")[0]!))
        .map((role) => [role, `${providerID}/${model}`]),
    );
    if (Object.keys(patch).length) saveSettings(db, patch);
  }

  async removeAuth(providerID: string): Promise<void> {
    await this.call(() => this.deps.api.removeAuth(providerID));
    if (this.deps.api.runtime === "builtin") return;
    await this.refresh();
  }

  stop(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = null;
  }

  /**
   * OpenCode only picks up new credentials after its instance is disposed. That would cut off
   * running agents, so wait until nothing is busy.
   */
  async refresh(): Promise<void> {
    this.stop();
    try {
      const busy = Object.values(await this.deps.api.sessionStatus()).some((s) => s.type !== "idle");
      if (!busy) {
        await this.deps.api.dispose();
        return;
      }
    } catch (error) {
      this.deps.logger.warn(`Could not reload OpenCode providers yet: ${errorMessage(error)}`);
    }
    this.refreshTimer = setTimeout(() => void this.refresh(), this.deps.refreshRetryMs ?? 5_000);
    this.refreshTimer.unref();
  }

  /** Report OpenCode's rejection of a login as a client error with its message. */
  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof OpencodeError && error.status < 502) {
        throw new HttpError(400, `Sign-in failed: ${error.message}`);
      }
      throw error;
    }
  }
}
