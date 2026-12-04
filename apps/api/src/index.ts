import { pathToFileURL } from "node:url";
import { loadConfig } from "./config.js";
import { consoleLogger } from "./log.js";
import { startServer } from "./server.js";

export { loadConfig, startServer };
export type { Config } from "./config.js";
export type { RunningServer } from "./server.js";

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const server = await startServer(loadConfig());
    let closing = false;
    const shutdown = (signal: string) => {
      if (closing) return;
      closing = true;
      consoleLogger.info(`${signal}: shutting down`);
      setTimeout(() => process.exit(0), 8_000).unref();
      server
        .close()
        .catch((error) => consoleLogger.error("Shutdown failed", error))
        .finally(() => process.exit(0));
    };
    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("unhandledRejection", (error) => consoleLogger.error("Unhandled rejection", error));
  } catch (error) {
    consoleLogger.error("Could not start", error);
    process.exit(1);
  }
}
