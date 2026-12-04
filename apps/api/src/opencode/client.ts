import { createOpencodeClient } from "@opencode-ai/sdk/v2/client";
import { Agent, fetch as undiciFetch } from "undici";
import { OpencodeError, type OpencodeApi, type OpencodeEvent, type RawProvider } from "./api.js";

const SHORT_MS = 30_000;
const HEALTH_MS = 3_000;
/** How long a person has to finish a browser sign-in. */
const OAUTH_MS = 10 * 60_000;

/**
 * Agent replies and device sign-ins can stay silent for many minutes. Node's built-in fetch gives
 * up after five, so use undici without those limits; every call carries its own abort signal.
 */
const dispatcher = new Agent({ headersTimeout: 0, bodyTimeout: 0 });

async function longFetch(request: Request): Promise<Response> {
  const body = request.body ? await request.arrayBuffer() : undefined;
  const response = await undiciFetch(request.url, {
    method: request.method,
    headers: [...request.headers],
    body,
    signal: request.signal,
    dispatcher,
  });
  return response as unknown as Response;
}

interface Result<T> {
  data?: T;
  error?: unknown;
  response?: Response;
}

function describeError(error: unknown, status: number): string {
  if (error && typeof error === "object") {
    const e = error as { message?: unknown; name?: unknown; data?: { message?: unknown } };
    if (typeof e.data?.message === "string") return e.data.message;
    if (typeof e.message === "string" && e.message) return e.message;
    if (typeof e.name === "string") return e.name;
  }
  if (typeof error === "string" && error) return error;
  return `OpenCode answered ${status}`;
}

async function unwrap<T>(call: Promise<Result<T>>): Promise<T> {
  let result: Result<T>;
  try {
    result = await call;
  } catch (error) {
    throw new OpencodeError(502, `OpenCode request failed: ${(error as Error).message}`);
  }
  const { response } = result;
  if (!response) {
    throw new OpencodeError(502, `OpenCode is not reachable: ${describeError(result.error, 502)}`);
  }
  if (!response.ok || result.error !== undefined) {
    throw new OpencodeError(response.status, describeError(result.error, response.status));
  }
  return result.data as T;
}

export function createOpencodeApi(options: { url: string; password: string }): OpencodeApi {
  const authorization = `Basic ${Buffer.from(`opencode:${options.password}`).toString("base64")}`;
  const client = createOpencodeClient({
    baseUrl: options.url,
    headers: { authorization },
    fetch: longFetch as typeof fetch,
  });
  const within = (ms = SHORT_MS) => ({ signal: AbortSignal.timeout(ms) });

  return {
    async health() {
      try {
        const data = await unwrap(client.global.health(within(HEALTH_MS)));
        return data.healthy === true;
      } catch {
        return false;
      }
    },

    async listProviders() {
      const data = await unwrap(client.provider.list({}, within()));
      return { all: data.all as RawProvider[], connected: data.connected };
    },
    async configProviders() {
      const data = await unwrap(client.config.providers({}, within()));
      return data.providers as RawProvider[];
    },
    async authMethods() {
      // The first call after a start can wait on plugin installation.
      return unwrap(client.provider.auth({}, within(90_000)));
    },
    async oauthAuthorize(providerID, method) {
      // Never send `inputs`: plugins read its presence as "interactive terminal login".
      return unwrap(client.provider.oauth.authorize({ providerID, method }, within(90_000)));
    },
    async oauthCallback(providerID, method, code) {
      await unwrap(
        client.provider.oauth.callback({ providerID, method, ...(code ? { code } : {}) }, within(OAUTH_MS)),
      );
    },
    async setApiKey(providerID, key) {
      await unwrap(client.auth.set({ providerID, auth: { type: "api", key } }, within()));
    },
    async removeAuth(providerID) {
      await unwrap(client.auth.remove({ providerID }, within()));
    },
    async dispose() {
      await unwrap(client.global.dispose(within()));
    },

    async listSessions() {
      return unwrap(client.session.list({ limit: 1000 }, within()));
    },
    async createSession(title, permission) {
      return unwrap(client.session.create({ title, permission }, within(90_000)));
    },
    async deleteSession(sessionID) {
      await unwrap(client.session.delete({ sessionID }, within()));
    },
    async sessionStatus() {
      return unwrap(client.session.status({}, within()));
    },
    async abort(sessionID) {
      await unwrap(client.session.abort({ sessionID }, within()));
    },
    async messages(sessionID) {
      return unwrap(client.session.messages({ sessionID }, within()));
    },
    async deleteMessage(sessionID, messageID) {
      await unwrap(client.session.deleteMessage({ sessionID, messageID }, within()));
    },
    async prompt(sessionID, input, signal) {
      return unwrap(client.session.prompt({ sessionID, ...input }, { signal }));
    },

    async subscribe(signal) {
      let failure: unknown;
      const { stream } = await client.event.subscribe(
        {},
        { signal, sseMaxRetryAttempts: 1, onSseError: (error) => (failure = error) },
      );
      // The SDK ends the stream quietly on a connection error; surface it so it can be logged.
      return (async function* () {
        yield* stream as AsyncIterable<OpencodeEvent>;
        if (failure && !signal.aborted) throw failure;
      })();
    },
    async rejectPermission(requestID) {
      await unwrap(client.permission.reply({ requestID, reply: "reject" }, within()));
    },
    async rejectQuestion(requestID) {
      await unwrap(client.question.reject({ requestID }, within()));
    },

    async mcpStatus() {
      return unwrap(client.mcp.status({}, within()));
    },
    async mcpConnect(name) {
      await unwrap(client.mcp.connect({ name }, within()));
    },
  };
}
