import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ChatService } from "./chat/service.js";
import type { Config } from "./config.js";
import type { Db } from "./db/index.js";
import { HeartbeatWorker } from "./heartbeat/worker.js";
import { MemoryVault, NoteConflict } from "./memory/vault.js";
import { v2Routes } from "./http/v2.js";
import { mailRoutes } from "./http/mail.js";
import type { TodoCovers } from "./library/covers.js";
import { MAX_BASE64_LENGTH } from "./repo/files.js";
import { HttpError } from "./errors.js";
import { chatRoutes, providerRoutes } from "./http/agents.js";
import { dataRoutes } from "./http/data.js";
import { bearerAuth } from "./http/util.js";
import type { Logger } from "./log.js";
import { MailService } from "./mail/service.js";
import { handleMcpRequest } from "./mcp/server.js";
import { OpencodeError, type OpencodeApi } from "./opencode/api.js";
import type { EventHub } from "./opencode/events.js";
import type { ProviderService } from "./opencode/providers.js";
import { SecretStore } from "./secrets.js";

const BODY_LIMIT = 2 * 1024 * 1024;
/** Chat messages carry attachments as data: URLs. */
const CHAT_BODY_LIMIT = 30 * 1024 * 1024;

export interface AppDeps {
  config: Config;
  db: Db;
  api: OpencodeApi;
  events: EventHub;
  chat: ChatService;
  providers: ProviderService;
  onLibraryQueued: () => void;
  onCaptureCreated?: () => void;
  logger: Logger;
  heartbeatMs?: number;
  heartbeat?: HeartbeatWorker;
  vault?: MemoryVault;
  covers?: TodoCovers;
  mail?: MailService;
}

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();
  const vault = deps.vault ?? new MemoryVault(deps.config.vaultDir, deps.config.dataDir);
  const mail = deps.mail ?? new MailService(deps.db, new SecretStore(deps.config.dataDir, deps.config.secretsKey));
  const heartbeat = deps.heartbeat ?? new HeartbeatWorker({ ...deps, vault, mail });
  const onTodoSaved = deps.covers?.schedule.bind(deps.covers);

  const limit = (maxSize: number) =>
    bodyLimit({ maxSize, onError: (c) => c.json({ error: "The request is too large" }, 413) });
  const normalLimit = limit(BODY_LIMIT);
  const filesLimit = limit(MAX_BASE64_LENGTH + 1024);
  const chatLimit = limit(CHAT_BODY_LIMIT);

  // Open: used by the container healthcheck.
  app.get("/health", async (c) => c.json({ ok: true, opencode: await deps.api.health() }));

  // Agents use their own token here; the app's API token is not accepted.
  app.use("/mcp", bearerAuth(deps.config.mcpToken), normalLimit);
  app.all("/mcp", (c) => handleMcpRequest(deps.db, c.req.raw, { vault, mail, onTodoSaved, onLibraryQueued: deps.onLibraryQueued }));

  const authenticate = bearerAuth(deps.config.apiToken);
  app.use("*", async (c, next) => {
    // /mcp has its own token (handled above); everything else needs the API token.
    if (c.req.path === "/mcp" || c.req.path === "/health") return next();
    return authenticate(c, next);
  });
  app.use("*", async (c, next) => {
    if (c.req.path === "/mcp") return next();
    const isChatSend = c.req.method === "POST" && /^\/chat\/sessions\/[^/]+\/messages$/.test(c.req.path);
    if (c.req.method === "POST" && c.req.path === "/files") return filesLimit(c, next);
    return (isChatSend ? chatLimit : normalLimit)(c, next);
  });

  app.route("/", dataRoutes({ ...deps, onTodoSaved }));
  app.route("/", v2Routes({ db: deps.db, vault, heartbeat }));
  app.route("/", mailRoutes(mail));
  app.route("/", providerRoutes(deps.providers));
  app.route("/", chatRoutes(deps));

  app.notFound((c) => c.json({ error: "Not found" }, 404));
  app.onError((error, c) => {
    if (error instanceof NoteConflict) return c.json({ error: error.message, current: error.current }, 409);
    if (error instanceof HttpError) return c.json({ error: error.message }, error.status);
    if (error instanceof OpencodeError) {
      deps.logger.warn(`${c.req.method} ${c.req.path}: OpenCode ${error.status}: ${error.message}`);
      const status = error.status === 404 ? 404 : 502;
      return c.json({ error: `OpenCode: ${error.message}` }, status);
    }
    deps.logger.error(`${c.req.method} ${c.req.path} failed`, error);
    return c.json({ error: "Internal server error" }, 500);
  });

  return app;
}
