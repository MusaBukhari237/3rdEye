import { existsSync } from "node:fs";
import path from "node:path";
import type { AgentRuntime } from "@thirdeye/contract";
import { parseSecretsKey } from "./secrets.js";

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export interface Config {
  apiToken: string;
  mcpToken: string;
  agentRuntime: AgentRuntime;
  opencodeUrl: string;
  opencodePassword: string;
  dataDir: string;
  vaultDir: string;
  vaultSeedDir?: string;
  secretsKey?: string;
  /** null when the VAPID variables are not all set: Web Push is then disabled. */
  vapid: VapidConfig | null;
  geminiApiKey: string | null;
  host: string;
  port: number;
  ytDlpPath: string;
  ffmpegPath: string;
  ffprobePath: string;
}

const MIN_TOKEN_LENGTH = 16;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // Docker Compose turns an unset `${VAR}` into an empty string, so treat empty as unset.
  const read = (name: string): string | undefined => {
    const value = env[name]?.trim();
    return value ? value : undefined;
  };

  const problems: string[] = [];
  const token = (name: string): string => {
    const value = read(name);
    if (!value) problems.push(`${name} is required`);
    else if (value.length < MIN_TOKEN_LENGTH) problems.push(`${name} must be at least ${MIN_TOKEN_LENGTH} characters`);
    return value ?? "";
  };

  const apiToken = token("API_TOKEN");
  const mcpToken = token("MCP_TOKEN");
  if (apiToken && apiToken === mcpToken) problems.push("MCP_TOKEN must be different from API_TOKEN");

  const agentRuntime = read("AGENT_RUNTIME") ?? "opencode";
  if (agentRuntime !== "opencode" && agentRuntime !== "builtin") problems.push("AGENT_RUNTIME must be opencode or builtin");
  const opencodePassword = read("OPENCODE_SERVER_PASSWORD");
  if (agentRuntime === "opencode" && !opencodePassword) problems.push("OPENCODE_SERVER_PASSWORD is required");
  const secretsKey = read("SECRETS_KEY");
  if (secretsKey) {
    try {
      parseSecretsKey(secretsKey);
    } catch {
      problems.push("SECRETS_KEY must encode 32 bytes in hex or base64");
    }
  }

  const port = Number(read("PORT") ?? 8080);
  if (!Number.isInteger(port) || port < 0 || port > 65535) problems.push("PORT must be a port number");

  const publicKey = read("VAPID_PUBLIC_KEY");
  const privateKey = read("VAPID_PRIVATE_KEY");
  const subject = read("VAPID_SUBJECT");
  if (subject && !/^(mailto:|https:\/\/)/.test(subject)) {
    problems.push("VAPID_SUBJECT must start with mailto: or https://");
  }

  if (problems.length) throw new Error(`Invalid configuration:\n- ${problems.join("\n- ")}`);

  const bundledSeed = path.join(import.meta.dirname, "vault-seed");
  return {
    apiToken,
    mcpToken,
    agentRuntime: agentRuntime as AgentRuntime,
    opencodeUrl: (read("OPENCODE_URL") ?? "http://opencode:4096").replace(/\/+$/, ""),
    opencodePassword: opencodePassword ?? "",
    dataDir: read("DATA_DIR") ?? "/data",
    vaultDir: read("VAULT_DIR") ?? "/vault",
    vaultSeedDir: read("VAULT_SEED_DIR") ?? (existsSync(bundledSeed) ? bundledSeed : undefined),
    secretsKey,
    vapid: publicKey && privateKey && subject ? { publicKey, privateKey, subject } : null,
    geminiApiKey: read("GEMINI_API_KEY") ?? null,
    host: read("API_HOST") ?? "0.0.0.0",
    port,
    ytDlpPath: read("YTDLP_PATH") ?? "yt-dlp",
    ffmpegPath: read("FFMPEG_PATH") ?? "ffmpeg",
    ffprobePath: read("FFPROBE_PATH") ?? "ffprobe",
  };
}
