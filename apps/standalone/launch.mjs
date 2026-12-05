import { createHmac, randomBytes, randomInt } from "node:crypto";
import { existsSync } from "node:fs";
import { link, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { isIP } from "node:net";
import path from "node:path";
import { createRequire } from "node:module";
import { ensureBundleLinks } from "./bundle-links.mjs";
import { directApiPath, loopback, normalizedIp, passThrough, publicOrigin, requestBoundary } from "./request.mjs";

const requireWeb = createRequire(new URL("./web/apps/web/server.js", import.meta.url));
const webDir = path.resolve(import.meta.dirname, "web/apps/web");
const randomSecret = () => randomBytes(32).toString("base64url");

async function secretsIn(dataDir) {
  const filename = path.join(dataDir, "server-secrets.json");
  if (!existsSync(filename)) {
    const temporary = `${filename}.${randomSecret()}.tmp`;
    const secrets = { apiToken: randomSecret(), mcpToken: randomSecret(), sessionSecret: randomSecret() };
    await writeFile(temporary, JSON.stringify(secrets), { mode: 0o600, flag: "wx" });
    try {
      await link(temporary, filename);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    } finally {
      await unlink(temporary);
    }
  }
  const secrets = JSON.parse(await readFile(filename, "utf8"));
  for (const key of ["apiToken", "mcpToken", "sessionSecret"]) {
    if (typeof secrets[key] !== "string" || secrets[key].length < 32) {
      throw new Error("The saved server secrets are invalid. Restore server-secrets.json from backup.");
    }
  }
  return secrets;
}

function desktopSession(secret) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const body = `${encode({ alg: "HS256" })}.${encode({ sub: "me", iat: now, exp: now + 30 * 86400 })}`;
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
}

async function run() {
  await ensureBundleLinks("api-links.json", "web-links.json");
  const desktop = process.argv.includes("--desktop");
  if (desktop && process.stdout.isTTY) throw new Error("Desktop mode must be started by the 3rdEye app.");
  const host = desktop ? "127.0.0.1" : process.env.HOST ?? "127.0.0.1";
  const rawPort = desktop ? process.env.THIRDEYE_DESKTOP_PORT ?? "0" : process.env.PORT ?? "4321";
  const port = Number(rawPort);
  if (!/^\d+$/.test(rawPort) || port > 65535) throw new Error("PORT must be between 0 and 65535.");
  const dataDir = path.resolve(process.env.DATA_DIR || "data");
  const vaultDir = path.resolve(process.env.VAULT_DIR || path.join(dataDir, "vault"));
  const passwordFile = path.join(dataDir, "password.bcrypt");
  const origin = desktop ? null : publicOrigin(process.env.PUBLIC_ORIGIN || process.env.PUBLIC_URL);
  const trustedProxies = new Set((desktop ? "" : process.env.TRUSTED_PROXIES ?? "")
    .split(",").map((ip) => normalizedIp(ip.trim())).filter(Boolean));
  if ([...trustedProxies].some((ip) => !isIP(ip))) throw new Error("TRUSTED_PROXIES must contain IP addresses separated by commas.");

  await Promise.all([mkdir(dataDir, { recursive: true, mode: 0o700 }), mkdir(vaultDir, { recursive: true })]);
  // Next works with paths relative to the current folder, which breaks on Windows when that is on another drive.
  process.chdir(webDir);
  const secrets = await secretsIn(dataDir);
  if (!desktop && !process.env.APP_PASSWORD_HASH && Buffer.byteLength(process.env.APP_PASSWORD ?? "") > 72) {
    throw new Error("APP_PASSWORD must be at most 72 bytes.");
  }
  const configuredPassword = desktop
    ? ""
    : process.env.APP_PASSWORD_HASH || (process.env.APP_PASSWORD ? await requireWeb("bcryptjs").hash(process.env.APP_PASSWORD, 12) : "");
  delete process.env.APP_PASSWORD;
  if (configuredPassword && !/^\$2[aby]\$\d{2}\$.{53}$/.test(configuredPassword)) {
    throw new Error("APP_PASSWORD_HASH must be a bcrypt hash.");
  }
  const needsSetup = () => !desktop && !configuredPassword && !existsSync(passwordFile);
  const code = !loopback(host) && host !== "localhost" && needsSetup() ? String(randomInt(100_000_000)).padStart(8, "0") : "";
  Object.assign(process.env, {
    NODE_ENV: "production",
    THIRDEYE_STANDALONE: "1",
    DEFAULT_TIMEZONE: process.env.DEFAULT_TIMEZONE || Intl.DateTimeFormat().resolvedOptions().timeZone,
    THIRDEYE_SETUP_CODE: code,
    THIRDEYE_PASSWORD_FILE: passwordFile,
    APP_PASSWORD_HASH: configuredPassword,
    THIRDEYE_HAS_PASSWORD: configuredPassword || existsSync(passwordFile) ? "1" : "",
    API_TOKEN: secrets.apiToken,
    SESSION_SECRET: secrets.sessionSecret,
  });

  let serve;
  const server = createServer((request, response) => {
    if (serve) serve(request, response);
    else response.writeHead(503).end("3rdEye is starting");
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen({ host, port }, resolve);
  });
  const address = server.address();
  const localHost = address.address === "0.0.0.0" ? "127.0.0.1" : address.address === "::" ? "::1" : address.address;
  const localAuthority = localHost.includes(":") ? `[${localHost}]` : localHost;
  const localUrl = `http://${localAuthority}:${address.port}`;
  process.env.PUBLIC_URL = origin?.origin ?? localUrl;
  process.env.TOOLS_DIR ||= path.join(import.meta.dirname, "tools");

  const { loadConfig, startServer } = await import("./api/dist/index.js");
  const api = await startServer(loadConfig({
    ...process.env,
    API_HOST: "127.0.0.1",
    PORT: "0",
    DATA_DIR: dataDir,
    VAULT_DIR: vaultDir,
    MCP_TOKEN: secrets.mcpToken,
  }));
  process.env.API_URL = `http://127.0.0.1:${api.port}`;
  const config = JSON.parse(await readFile(path.join(webDir, "standalone-config.json"), "utf8"));
  process.env.__NEXT_PRIVATE_STANDALONE_CONFIG = JSON.stringify(config);
  const app = requireWeb("next")({ dev: false, dir: webDir, conf: config });
  await app.prepare();
  const handle = app.getRequestHandler();
  process.env.__NEXT_PRIVATE_ORIGIN = localUrl;
  serve = (request, response) => {
    if (!requestBoundary(request, { origin, trustedProxies, desktop }, needsSetup())) {
      response.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
      response.end("This address is not allowed. Use the server IP or configure PUBLIC_ORIGIN.");
      return;
    }
    if (directApiPath(request.url)) {
      passThrough(request, response, api.port);
      return;
    }
    process.env.THIRDEYE_HAS_PASSWORD = configuredPassword || existsSync(passwordFile) ? "1" : "";
    handle(request, response).catch((error) => {
      console.error("Web request failed:", error);
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  };
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    setTimeout(() => process.exit(1), 8_000).unref();
    server.close();
    server.closeAllConnections();
    await api.close();
    process.exit(0);
  };
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => void stop());

  const actualPort = address.port;
  if (desktop) {
    // This pipe belongs to the desktop process. No HTTP route issues this cookie.
    process.stdout.write(`THIRDEYE_READY ${JSON.stringify({ port: actualPort, session: desktopSession(secrets.sessionSecret) })}\n`);
    process.stdin.resume();
    process.stdin.once("end", () => void stop());
  } else {
    const printable = host.includes(":") ? `[${host}]` : host;
    console.log(`3rdEye is listening on http://${printable}:${actualPort}`);
    if (code) console.log(`3rdEye first-run setup code: ${code}`);
  }
}

run().catch((error) => {
  console.error("3rdEye could not start:", error);
  process.exit(1);
});
