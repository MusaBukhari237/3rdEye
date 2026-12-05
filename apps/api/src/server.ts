/** Build every part of the API and start it. */
import path from "node:path";
import { serve, type ServerType } from "@hono/node-server";
import { createApp, createContext, createModules } from "./app.js";
import type { Config } from "./config.js";
import type { Skills } from "./core/skills.js";
import { openDatabase } from "./db/index.js";
import { errorMessage } from "./errors.js";
import { consoleLogger, type Logger } from "./log.js";
import { MemoryVault } from "./memory/vault.js";
import { startOverIfAsked } from "./modules/yours.js";
import { ReminderScheduler } from "./reminders/scheduler.js";
import { SecretStore } from "./secrets.js";

export interface RunningServer {
  port: number;
  close(): Promise<void>;
}

export async function startServer(config: Config, logger: Logger = consoleLogger, restart?: () => void): Promise<RunningServer> {
  const vault = new MemoryVault(config.vaultDir, config.dataDir);
  const db = openDatabase(path.join(config.dataDir, "home.db"));
  startOverIfAsked(config, db);
  if (config.vaultSeedDir) vault.seed(config.vaultSeedDir);
  const ctx = createContext({ config, db, vault, logger, secrets: new SecretStore(config.dataDir, config.secretsKey) });
  if (restart) ctx.restart = restart;
  const modules = createModules(ctx);
  const app = createApp(ctx, modules);
  const scheduler = new ReminderScheduler({ db, notices: ctx.notices, logger });

  const { server, port } = await new Promise<{ server: ServerType; port: number }>((resolve, reject) => {
    const instance = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) =>
      resolve({ server: instance, port: info.port }),
    );
    instance.once("error", reject);
  }).catch((error: unknown) => {
    db.close();
    throw error;
  });
  (ctx.skills as Skills).url = `http://127.0.0.1:${port}/mcp`;

  const syncVault = () => {
    try {
      if (vault.syncExternal()) ctx.live.changed("memory");
    } catch (error) {
      logger.warn(`Could not sync vault history: ${errorMessage(error)}`);
    }
  };
  syncVault();
  const vaultTimer = setInterval(syncVault, 15_000);
  scheduler.start();
  // One broken part must not keep the rest from starting.
  for (const module of modules) {
    try {
      await module.start?.();
    } catch (error) {
      logger.error("A part of 3rdEye could not start", error);
    }
  }
  logger.info(`3rdEye API listening on port ${port} (data in ${config.dataDir})`);

  let closing: Promise<void> | undefined;
  return {
    port,
    close: () => closing ??= (async () => {
      clearInterval(vaultTimer);
      scheduler.stop();
      await Promise.allSettled(modules.map((module) => module.stop?.()));
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        // Open event streams would otherwise keep the server from closing.
        if ("closeAllConnections" in server) server.closeAllConnections();
      });
      syncVault();
      db.close();
    })(),
  };
}
