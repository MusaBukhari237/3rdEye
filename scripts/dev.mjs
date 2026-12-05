// The whole app for development: real API on a throwaway folder plus the web app with hot reload.
//   pnpm dev [name] [--port 4400] [--fresh]
// Each name has its own data in .dev/<name>, so several people (or agents) can run one at the same time.
// The password is "dev". The API listens on port + 1.
import { spawn } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const root = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const port = Number(option("--port") ?? 4400);
const name = args[0] && !args[0].startsWith("--") ? args[0] : "main";
if (!/^[\w-]+$/.test(name)) throw new Error("Use letters, digits and dashes for the name");
const dir = path.join(root, ".dev", name);
if (args.includes("--fresh")) rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });

const bcrypt = createRequire(path.join(root, "apps/web/package.json"))("bcryptjs");
const api = {
  API_TOKEN: "dev-api-token-0123456789", MCP_TOKEN: "dev-mcp-token-0123456789", API_HOST: "127.0.0.1", PORT: String(port + 1),
  DATA_DIR: path.join(dir, "data"), VAULT_DIR: path.join(dir, "vault"), VAULT_SEED_DIR: path.join(root, "vault"),
  DEFAULT_TIMEZONE: Intl.DateTimeFormat().resolvedOptions().timeZone, PUBLIC_URL: `http://127.0.0.1:${port}`,
};
const web = {
  API_URL: `http://127.0.0.1:${port + 1}`, API_TOKEN: api.API_TOKEN, SESSION_SECRET: "dev-session-secret-0123456789-0123456789",
  APP_PASSWORD_HASH: bcrypt.hashSync("dev", 4), NEXT_DIST_DIR: `.next/dev-${name}`,
};
const children = [
  ["apps/api", ["node", "--import", "tsx", "--watch", "src/index.ts"], api],
  ["apps/web", ["node", "node_modules/next/dist/bin/next", "dev", "-p", String(port)], web],
].map(([cwd, [command, ...rest], env]) =>
  spawn(command, rest, { cwd: path.join(root, cwd), env: { ...process.env, ...env }, stdio: "inherit" }));
const stop = () => {
  for (const child of children) child.kill();
};
for (const child of children) child.once("exit", (code) => { stop(); process.exitCode = code ?? 0; });
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
