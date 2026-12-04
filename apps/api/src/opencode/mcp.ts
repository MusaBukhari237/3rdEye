import { errorMessage } from "../errors.js";
import type { Logger } from "../log.js";
import type { OpencodeApi } from "./api.js";

/**
 * Agents reach to-dos and the library through this API's MCP endpoint (named "home" in
 * vault/opencode.json). If OpenCode failed to connect while the API was down, it does not retry
 * by itself, so reconnect before asking an agent to do something.
 */
export async function ensureHomeMcp(api: OpencodeApi, logger: Logger): Promise<void> {
  try {
    const home = (await api.mcpStatus()).home;
    if (home && home.status !== "connected") {
      logger.warn(`OpenCode's "home" MCP server is ${home.status}; reconnecting`);
      await api.mcpConnect("home");
    }
  } catch (error) {
    logger.warn(`Could not check OpenCode's MCP connection: ${errorMessage(error)}`);
  }
}
