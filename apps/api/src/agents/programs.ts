import { createHash } from "node:crypto";
import { createWriteStream, existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { access, chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ConnectionKind, ConnectionType } from "@thirdeye/contract/agents";
import { AgentError } from "../context.js";
import { boundedText } from "../builtin/providers.js";
import { commandOutput, ownedPath, program, type Command } from "./process.js";
import { binaryAdapters } from "./registry.js";

type TypeInfo = Omit<ConnectionType, "installed" | "version" | "multiple">;
export const types: TypeInfo[] = [
  { kind: "claude", style: "cli", name: "Claude", maker: "Anthropic", blurb: "If you pay for Claude Pro or Max.", recommended: true, url: "https://claude.com/product/claude-code" },
  { kind: "codex", style: "cli", name: "Codex", maker: "OpenAI", blurb: "If you pay for ChatGPT Plus or Pro.", recommended: true, url: "https://openai.com/codex/" },
  { kind: "antigravity", style: "cli", name: "Antigravity", maker: "Google", blurb: "With your Google account. Free to start.", recommended: true, url: "https://antigravity.google/" },
  { kind: "grok", style: "cli", name: "Grok", maker: "xAI", blurb: "If you pay for SuperGrok.", recommended: false, url: "https://x.ai/grok" },
  { kind: "opencode", style: "cli", name: "OpenCode", maker: "OpenCode", blurb: "The models you already set up in OpenCode.", recommended: false, url: "https://opencode.ai/" },
  { kind: "anthropic", style: "key", name: "Anthropic API", maker: "Anthropic", blurb: "Pay as you go, with a key from Anthropic.", recommended: false, url: "https://console.anthropic.com/" },
  { kind: "openai", style: "key", name: "OpenAI API", maker: "OpenAI", blurb: "Pay as you go, with a key from OpenAI.", recommended: false, url: "https://platform.openai.com/api-keys" },
  { kind: "gemini", style: "key", name: "Gemini API", maker: "Google", blurb: "Pay as you go, or free, with a key from Google.", recommended: false, url: "https://aistudio.google.com/apikey" },
  { kind: "openrouter", style: "key", name: "OpenRouter", maker: "OpenRouter", blurb: "Many models with one key, pay as you go.", recommended: false, url: "https://openrouter.ai/keys" },
  { kind: "ollama", style: "url", name: "Ollama", maker: "Ollama", blurb: "Free models that run on this computer.", recommended: false, url: "https://ollama.com/" },
  { kind: "custom", style: "url", name: "Custom", maker: "", blurb: "Another service, by its address.", recommended: false, url: "" },
];

export type CliKind = "claude" | "codex" | "antigravity" | "grok" | "opencode";
export const cli = {
  claude: { name: "claude", home: "CLAUDE_CONFIG_DIR", login: ["auth", "login"], logout: ["auth", "logout"], status: ["auth", "status", "--text"] },
  codex: { name: "codex", home: "CODEX_HOME", login: ["login", "--device-auth"], logout: ["logout"], status: ["login", "status"] },
  antigravity: { name: "agy", home: "AGY_HOME", login: ["acp", "--login"], logout: [], status: [] },
  grok: { name: "grok", home: "GROK_HOME", login: ["login", "--device-auth"], logout: ["logout"], status: [] },
  opencode: { name: "opencode", home: "OPENCODE_CONFIG_DIR", login: ["auth", "login"], logout: ["auth", "logout"], status: [] },
} satisfies Record<CliKind, { name: string; home: string; login: string[]; logout: string[]; status: string[] }>;

const npmAdapters = {
  claude: { name: "@agentclientprotocol/claude-agent-acp", version: "0.115.0", bin: "claude-agent-acp", args: [] },
  codex: { name: "@agentclientprotocol/codex-acp", version: "2.13.0", bin: "codex-acp", args: [] },
  grok: { name: "@xai-official/grok", version: "1.0.104", bin: "grok", args: ["--no-auto-update", "agent", "--no-leader", "stdio"] },
} satisfies Partial<Record<CliKind, { name: string; version: string; bin: string; args: string[] }>>;

export function isCli(kind: ConnectionKind): kind is CliKind {
  return Object.hasOwn(cli, kind);
}

export function native(kind: CliKind): string | undefined {
  const name = cli[kind].name;
  const override = process.env["THIRDEYE_" + kind.toUpperCase() + "_PATH"];
  if (override && path.isAbsolute(override) && statSync(override, { throwIfNoEntry: false })?.isFile()) return override;
  const onPath = program(name);
  if (onPath) return onPath;
  const home = homedir();
  const directories = [path.join(home, ".local/bin")];
  if (kind === "codex" && process.env.LOCALAPPDATA) directories.push(path.join(process.env.LOCALAPPDATA, "Programs/OpenAI/Codex/bin"));
  if (kind === "opencode") directories.push(path.join(home, ".opencode/bin"), path.join(home, ".bun/bin"));
  if (kind === "antigravity") directories.push(path.join(home, ".antigravity/bin"), path.join(home, ".gemini/antigravity-cli/bin"));
  if (process.env.LOCALAPPDATA) directories.push(path.join(process.env.LOCALAPPDATA, "Microsoft/WinGet/Links"));
  return directories.map((dir) => path.join(dir, name + (process.platform === "win32" ? ".exe" : ""))).find(existsSync);
}

export function cliEnv(kind: CliKind, home: string): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(?:CLAUDE|ANTHROPIC|OPENAI_|CODEX_CONFIG$|MODEL_PROVIDER$|DEFAULT_AUTH_REQUEST$|THIRDEYE_|API_TOKEN$|MCP_TOKEN$|SECRETS_KEY$|SESSION_SECRET$|APP_PASSWORD|GEMINI_API_KEY$|GOOGLE_API_KEY$|OPENROUTER_API_KEY$|COMPOSIO_API_KEY$|XAI_API_KEY$)/i.test(key) &&
      !(kind === "claude" && key === "CLAUDE_CONFIG_DIR")) delete env[key];
  }
  if (home) {
    env[cli[kind].home] = home;
    if (kind === "opencode") for (const key of ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME"]) env[key] = home;
    if (kind === "grok" || kind === "antigravity") {
      env.HOME = home;
      env.USERPROFILE = home;
      env.APPDATA = home;
      env.LOCALAPPDATA = home;
    }
  }
  const claude = kind === "claude" && native(kind);
  if (claude) env.CLAUDE_CODE_EXECUTABLE = claude;
  if (kind === "antigravity") env.AGY_CLI_DISABLE_AUTO_UPDATE = "true";
  if (kind === "grok") for (const app of ["CURSOR", "CLAUDE"]) for (const key of ["RULES", "AGENTS", "SKILLS", "MCPS", "HOOKS"]) env["GROK_" + app + "_" + key + "_ENABLED"] = "false";
  if (kind === "codex") {
    env.CODEX_ACP_PROMPT_SUGGESTIONS = "false";
    const codex = native(kind);
    if (codex) env.CODEX_PATH = codex;
  }
  return env;
}

function platformKey(): string {
  return process.platform + "-" + (process.arch === "arm64" ? "aarch64" : process.arch === "x64" ? "x86_64" : process.arch);
}

type Binary = { archive: string; cmd: string; sha256: string; args?: string[] };
function binary(kind: CliKind): Binary | undefined {
  if (kind !== "antigravity" && kind !== "opencode") return;
  return (binaryAdapters[kind] as Record<string, Binary>)[platformKey()];
}

async function exists(file: string): Promise<boolean> {
  return access(file).then(() => true, () => false);
}

const resolvePackage = createRequire(import.meta.url).resolve;

export async function adapter(root: string, kind: CliKind): Promise<Command | undefined> {
  const executable = native(kind);
  if ((kind === "claude" || kind === "codex") && !executable) return;
  if (executable && kind === "antigravity") return { file: executable, args: ["acp", "--process-per-session", "--disable-telemetry", "--include-default-customizations=false"] };
  if (executable && kind === "opencode") return { file: executable, args: ["acp"] };
  if (executable && kind === "grok") return { file: executable, args: ["--no-auto-update", "agent", "stdio"] };
  const override = process.env.THIRDEYE_ACP_DIR;
  const dir = override ? path.resolve(override) : path.join(root, kind);
  if (kind === "claude" || kind === "codex" || kind === "grok") {
    const spec = npmAdapters[kind];
    let folder = path.join(dir, "node_modules", spec.name);
    if (!override && kind !== "grok") {
      try { folder = path.dirname(resolvePackage(spec.name + "/package.json")); }
      catch { return; }
    }
    try {
      const meta = JSON.parse(await readFile(path.join(folder, "package.json"), "utf8")) as { version?: string; bin?: Record<string, string> | string };
      const bin = typeof meta.bin === "string" ? meta.bin : meta.bin?.[spec.bin];
      if (meta.version === spec.version && bin) {
        const entry = path.resolve(folder, bin);
        if (ownedPath(folder, entry) && await exists(entry)) return { file: process.execPath, args: [entry, ...spec.args] };
      }
    } catch { /* The pinned adapter is not installed. */ }
  } else {
    const spec = binary(kind);
    if (!spec) return;
    const file = path.resolve(dir, spec.cmd);
    if (await exists(file) && ownedPath(dir, file)) return { file, args: spec.args ?? [] };
  }
}

export async function verifiedDownload(url: string, file: string, sha256: string, signal: AbortSignal): Promise<void> {
  const response = await fetch(url, { signal });
  if (!response.ok || !response.body) throw new AgentError("The download could not start. Try again.");
  const hash = createHash("sha256");
  let bytes = 0;
  const measure = new Transform({ transform(chunk: Buffer, _encoding, done) {
    bytes += chunk.length;
    if (bytes > 350 * 1024 * 1024) return done(new AgentError("The download is too large."));
    hash.update(chunk);
    done(null, chunk);
  } });
  await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), measure, createWriteStream(file, { flags: "wx", mode: 0o600 }), { signal });
  if (hash.digest("hex") !== sha256) throw new AgentError("The download did not pass its security check. Try again.");
}

export async function installAdapter(root: string, kind: CliKind, signal: AbortSignal, progress: (line: string) => void): Promise<void> {
  if (kind === "claude" || kind === "codex") {
    if (!native(kind)) await installOfficial(root, kind, signal, progress);
    if (!await adapter(root, kind)) throw new AgentError("The program or its connection files are missing. Restart 3rdEye and try again.");
    return;
  }
  if (await adapter(root, kind)) return;
  if (process.env.THIRDEYE_ACP_DIR) throw new AgentError("The configured adapter folder does not contain the pinned program.");
  await mkdir(root, { recursive: true });
  const target = path.join(root, kind);
  if (!ownedPath(root, target)) throw new AgentError("The install folder is outside 3rdEye.");
  const stage = await mkdtemp(path.join(root, ".install-"));
  try {
    if (kind === "grok") {
      const npm = program("npm");
      if (!npm) throw new AgentError("Install Node.js with npm and try again.");
      const spec = npmAdapters[kind];
      progress("Downloading version " + spec.version + ".");
      const output = await commandOutput({ file: npm, args: ["install", "--ignore-scripts", "--no-fund", "--no-audit", "--prefix", stage, spec.name + "@" + spec.version] }, signal);
      if (output.code) throw new AgentError("The program could not be downloaded. Check your connection and try again.");
    } else {
      const spec = binary(kind);
      if (!spec) throw new AgentError("This program is unavailable for this machine.");
      const tar = program("tar");
      if (!tar) throw new AgentError("Install tar and try again.");
      const archive = path.join(stage, "download.archive");
      progress("Downloading the program.");
      await verifiedDownload(spec.archive, archive, spec.sha256, signal);
      progress("Checking and unpacking the download.");
      const result = await commandOutput({ file: tar, args: ["-xf", archive, "-C", stage] }, signal);
      if (result.code) throw new AgentError("The program could not be unpacked.");
      await rm(archive);
      await chmod(path.join(stage, spec.cmd), 0o755);
    }
    signal.throwIfAborted();
    await rm(target, { recursive: true, force: true });
    await rename(stage, target);
    if (!await adapter(root, kind)) throw new AgentError("The downloaded program could not be started.");
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

async function installOfficial(root: string, kind: "claude" | "codex", signal: AbortSignal, progress: (line: string) => void) {
  const windows = process.platform === "win32";
  const runner = program(windows ? "powershell" : kind === "claude" ? "bash" : "sh");
  if (!runner) throw new AgentError("Open the AI account’s website and follow its install steps.");
  await mkdir(root, { recursive: true, mode: 0o700 });
  const stage = await mkdtemp(path.join(root, ".official-"));
  try {
    const file = path.join(stage, windows ? "install.ps1" : "install.sh");
    const url = (kind === "claude" ? "https://claude.ai/install" : "https://chatgpt.com/codex/install") + (windows ? ".ps1" : ".sh");
    progress("Getting the official installer.");
    const response = await fetch(url, { signal });
    const final = new URL(response.url || url);
    if (!response.ok || final.protocol !== "https:" ||
      !/^(?:claude.ai|chatgpt.com|install-cdn.claude.ai|releases.openai.com|storage.googleapis.com|raw.githubusercontent.com)$/i.test(final.hostname)) {
      await response.body?.cancel();
      throw new AgentError("The official installer could not be downloaded. Try again from the account’s website.");
    }
    const source = await boundedText(response, 512_000);
    if (!source.trim() || source.length > 512_000 || /^\s*</.test(source)) throw new AgentError("The installer could not be read.");
    await writeFile(file, source, { mode: 0o600, flag: "wx" });
    progress("Running the official installer.");
    const env = { ...cliEnv(kind, ""), CODEX_NON_INTERACTIVE: "1", TEMP: stage, TMP: stage, TMPDIR: stage };
    const args = windows ? ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file] : [file];
    const { code } = await commandOutput({ file: runner, args }, signal, { env, cwd: stage });
    if (code || !native(kind)) throw new AgentError("The program could not finish installing. Open its website for the install steps.");
  } finally { await rm(stage, { recursive: true, force: true }); }
}