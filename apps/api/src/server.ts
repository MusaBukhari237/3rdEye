/** Build every part of the API and start it. */
import path from "node:path";
import { serve, type ServerType } from "@hono/node-server";
import { createApp } from "./app.js";
import { BuiltinRuntime } from "./builtin/runtime.js";
import { CaptureWorker } from "./captures/worker.js";
import { ChatService } from "./chat/service.js";
import type { Config } from "./config.js";
import { openDatabase } from "./db/index.js";
import { HeartbeatWorker } from "./heartbeat/worker.js";
import { MemoryVault } from "./memory/vault.js";
import { TodoCovers } from "./library/covers.js";
import { attachActivity } from "./repo/activity.js";
import { createGeminiExtractor } from "./library/gemini.js";
import { createMediaTools } from "./library/media.js";
import { LibraryWorker } from "./library/worker.js";
import { consoleLogger, type Logger } from "./log.js";
import { MailService } from "./mail/service.js";
import { createOpencodeApi } from "./opencode/client.js";
import { EventHub } from "./opencode/events.js";
import { ProviderService } from "./opencode/providers.js";
import { createPushSender } from "./reminders/push.js";
import { ReminderScheduler } from "./reminders/scheduler.js";
import { chatSessionAgent } from "./repo/chatSessions.js";
import { SecretStore } from "./secrets.js";

export interface RunningServer {
  port: number;
  close(): Promise<void>;
}

export async function startServer(config: Config, logger: Logger = consoleLogger): Promise<RunningServer> {
  const vault = new MemoryVault(config.vaultDir, config.dataDir);
  if (config.vaultSeedDir) vault.seed(config.vaultSeedDir);
  const db = openDatabase(path.join(config.dataDir, "home.db"));
  const secrets = new SecretStore(config.dataDir, config.secretsKey);
  const mail = new MailService(db, secrets);
  const readRules = () => vault.standingRules();
  const covers = new TodoCovers(db);
  const onLibraryQueued = () => library.kick();
  const builtin = config.agentRuntime === "builtin" ? new BuiltinRuntime({
    db, secrets, vaultDir: config.vaultDir, seedDir: config.vaultSeedDir,
    tools: { vault, mail, onTodoSaved: (todo) => covers.schedule(todo), onLibraryQueued },
  }) : undefined;
  const api = builtin ?? createOpencodeApi({ url: config.opencodeUrl, password: config.opencodePassword });
  const events = new EventHub(api, {
    onActivity: (session, activity, agent) => {
      const actor = agent ?? chatSessionAgent(db, session);
      return actor ? attachActivity(db, activity, session, actor) : undefined;
    },
    isChatSession: (id) => chatSessionAgent(db, id) !== undefined,
    logger,
  });
  const chat = new ChatService({ db, api, events, logger, readRules });
  const providers = new ProviderService({ api, logger, db });
  if (!config.vapid) logger.warn("VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT are not all set: Web Push is off");
  const scheduler = new ReminderScheduler({
    db,
    push: config.vapid ? createPushSender(config.vapid, logger) : null,
    logger,
  });
  const library = new LibraryWorker({
    db,
    api,
    events,
    dataDir: config.dataDir,
    readRules,
    media: createMediaTools(config),
    gemini: config.geminiApiKey ? createGeminiExtractor(config.geminiApiKey) : null,
    logger,
  });
  const captures = new CaptureWorker({ db, api, events, logger, readRules });
  const heartbeat = new HeartbeatWorker({ db, api, events, vault, covers, logger, mail });
  const app = createApp({
    config,
    db,
    api,
    events,
    chat,
    providers,
    logger,
    heartbeat,
    vault,
    covers,
    mail,
    onLibraryQueued,
    onCaptureCreated: () => captures.kick(),
  });

  const { server, port } = await new Promise<{ server: ServerType; port: number }>((resolve, reject) => {
    const instance = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) =>
      resolve({ server: instance, port: info.port }),
    );
    instance.once("error", reject);
  }).catch((error: unknown) => {
    db.close();
    throw error;
  });

  const syncVault = () => {
    try {
      vault.syncExternal();
    } catch (error) {
      logger.warn("Could not sync vault history: " + (error instanceof Error ? error.message : String(error)));
    }
  };
  syncVault();
  const vaultTimer = setInterval(syncVault, 15_000);
  events.start();
  scheduler.start();
  library.start();
  captures.start();
  heartbeat.start();
  logger.info(`3rdEye API listening on port ${port} (data in ${config.dataDir})`);

  let closing: Promise<void> | undefined;
  return {
    port,
    close: () => closing ??= (async () => {
      clearInterval(vaultTimer);
      const heartbeatStopped = heartbeat.stop();
      const coversStopped = covers.stop();
      library.stop();
      captures.stop();
      scheduler.stop();
      providers.stop();
      events.stop();
      const runtimeStopped = builtin?.shutdown();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        // Open event streams would otherwise keep the server from closing.
        if ("closeAllConnections" in server) server.closeAllConnections();
      });
      await Promise.all([heartbeatStopped, coversStopped, runtimeStopped, ...(builtin ? [captures.idle(), library.idle(), chat.idleAll()] : [])]);
      syncVault();
      db.close();
    })(),
  };
}
