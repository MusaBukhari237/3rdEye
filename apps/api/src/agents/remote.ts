import type { ChildProcess } from "node:child_process";
import { createServer, request, type Server } from "node:http";
import { chmod, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { networkInterfaces } from "node:os";
import path from "node:path";
import type { Remote } from "@thirdeye/contract/agents";
import { AgentError, type AppContext } from "../context.js";
import { badRequest } from "../errors.js";
import { getSettings, saveSettings } from "../repo/settings.js";
import { publicOrigin, localHostName } from "./connect.js";
import { commandOutput, killTree, ownedPath, program, startProcess, type Command } from "./process.js";
import { verifiedDownload } from "./programs.js";

const version = "2026.11.2";
const downloads: Record<string, [string, string]> = {
  "win32-x64": ["windows-amd64.exe", "555b46c85582461d189cac30d14ad05480d612613801be9f110b8ce08c5b2113"],
  "linux-x64": ["linux-amd64", "56f13335143ec0e22772963290683a84a04114a35ec64cbc794a4d39ff9bb8cf"],
  "linux-arm64": ["linux-arm64", "04a7b7f08bce85d56b26ffe1fdbfbb21a074495a363d16f0783c40e25b5c5281"],
  "darwin-x64": ["darwin-amd64.tgz", "6153d9ec629174882a3adbff2f7dc5a24b4f3bdd7ccc38eaa84fba26eb890311"],
  "darwin-arm64": ["darwin-arm64.tgz", "f6d58eeec91ad1ec5fd1f7e4a587303772929b2625be5d24068033851c36ff55"],
};
type State = Pick<Remote, "status" | "url" | "error">;
type Method = "tunnel" | "lan";
const off: State = { status: "off", url: "", error: "" };

export function passwordIsSet(value = process.env.THIRDEYE_HAS_PASSWORD) { return value === undefined || value === "1"; }

export function lanAddress(networks = networkInterfaces()): string | undefined {
  const addresses = Object.entries(networks).filter(([label]) => !/virtual|vEthernet|docker|hyper-v|wsl|tailscale|vpn/i.test(label)).flatMap(([, entries]) => entries ?? []);
  return addresses.find(({ family, internal, address }) =>
    family === "IPv4" && !internal && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(address))?.address;
}

export function tunnelAddress(text: string): string {
  return /\bhttps:\/\/[a-z0-9]+(?:-[a-z0-9]+)+\.trycloudflare\.com(?![a-z0-9.-])/i.exec(text)?.[0] ?? "";
}

export class RemoteAccess {
  private readonly root: string;
  private readonly state: Record<Method, State> = { tunnel: off, lan: off };
  private readonly active = new Map<Method, { abort: AbortController; task?: Promise<void>; close?: () => Promise<void> }>();

  constructor(private readonly ctx: AppContext) { this.root = path.resolve(ctx.config.dataDir, "remote"); }

  info(origin: URL): Remote {
    const tunnel = passwordIsSet() ? this.state.tunnel : off;
    const lan = passwordIsSet() ? this.state.lan : off;
    const needed = localHostName(origin.hostname);
    return { ...tunnel, needed, qr_text: tunnel.url, lan: { ...lan, qr_text: lan.url } };
  }

  restore() {
    if (!process.env.PUBLIC_URL || !passwordIsSet()) return;
    const origin = publicOrigin(process.env.PUBLIC_URL);
    if (!localHostName(origin.hostname)) return;
    const settings = getSettings(this.ctx.db);
    for (const method of ["lan", "tunnel"] as const) if (settings["remote." + method] === true) this.start(origin, method);
  }

  start(origin: URL, method: Method): Remote {
    if (!passwordIsSet()) throw badRequest("Set an app password before turning on phone access.");
    if (!localHostName(origin.hostname) || origin.protocol !== "http:" || Number(origin.port || 80) === this.ctx.config.port) {
      throw badRequest("Open 3rdEye from its local app address to start a link.");
    }
    if (this.active.has(method)) return this.info(origin);
    saveSettings(this.ctx.db, { ["remote." + method]: true });
    const run: NonNullable<ReturnType<typeof this.active.get>> = { abort: new AbortController() };
    this.active.set(method, run);
    this.update(method, { status: "starting", url: "", error: "" });
    run.task = Promise.resolve().then(() => method === "tunnel" ? this.tunnel(origin, run) : this.lan(origin, run)).catch((error: unknown) => {
      if (!run.abort.signal.aborted) this.update(method, { status: "failed", url: "",
        error: error instanceof AgentError ? error.message : "Could not start phone access. Try again." });
    }).finally(() => {
      if (this.state[method].status !== "on" && this.active.get(method) === run) this.active.delete(method);
    });
    return this.info(origin);
  }

  async stop(method: Method, remember = true) {
    if (remember) saveSettings(this.ctx.db, { ["remote." + method]: false });
    const run = this.active.get(method);
    run?.abort.abort();
    await run?.task;
    await run?.close?.();
    if (this.active.get(method) === run) {
      this.active.delete(method);
      this.update(method, off);
    }
  }

  async close() { await Promise.all([this.stop("tunnel", false), this.stop("lan", false)]); }

  private update(method: Method, next: State) {
    this.state[method] = next;
    this.ctx.live.changed("remote");
  }

  private async lan(origin: URL, run: { abort: AbortController; close?: () => Promise<void> }) {
    const ip = lanAddress();
    if (!ip) throw new AgentError("No home network was found. Connect to Wi-Fi or Ethernet and try again.");
    const proxy = this.forward(origin, (host) => host === ip + ":" + port, run.abort.signal);
    let port = 0;
    await new Promise<void>((resolve, reject) => {
      proxy.once("error", reject);
      proxy.listen(0, ip, () => {
        const address = proxy.address();
        if (address && typeof address !== "string") port = address.port;
        resolve();
      });
    });
    run.close = () => closeServer(proxy);
    if (run.abort.signal.aborted) { await run.close(); return; }
    this.update("lan", { status: "on", url: "http://" + ip + ":" + port, error: "" });
  }

  private async tunnel(origin: URL, run: { abort: AbortController; close?: () => Promise<void> }) {
    const startup = AbortSignal.any([run.abort.signal, AbortSignal.timeout(90_000)]);
    const file = await this.cloudflared(startup);
    startup.throwIfAborted();
    let publicHost = "";
    const proxy = this.forward(origin, (host) => publicHost !== "" && host === publicHost, run.abort.signal, true);
    await new Promise<void>((resolve, reject) => { proxy.once("error", reject); proxy.listen(0, "127.0.0.1", resolve); });
    const address = proxy.address();
    if (!address || typeof address === "string") { await closeServer(proxy); throw new AgentError("Could not open the local connection."); }
    const configDir = path.join(this.root, "cloudflare-config");
    await mkdir(configDir, { recursive: true });
    const command: Command = { file, args: ["tunnel", "--no-autoupdate", "--protocol", "http2", "--url", "http://127.0.0.1:" + address.port] };
    let child: ChildProcess;
    try { child = startProcess(command, { cwd: configDir,
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: configDir, USERPROFILE: configDir, APPDATA: configDir, XDG_CONFIG_HOME: configDir } }); }
    catch (error) { await closeServer(proxy); throw error; }
    run.close = (() => {
      let closing: Promise<unknown> | undefined;
      return async () => { await (closing ??= Promise.all([killTree(child), closeServer(proxy)])); };
    })();
    child.stdin?.end();
    this.registerTunnelExit(child, run);
    await new Promise<void>((resolve, reject) => {
      let tail = "";
      const fail = () => { finish(); reject(new AgentError("The link could not start. Check your internet connection and try again.")); };
      const onData = (data: Buffer) => {
        tail = (tail + data.toString()).slice(-4_000);
        const url = tunnelAddress(tail);
        if (!url || startup.aborted) return;
        publicHost = new URL(url).host;
        this.update("tunnel", { status: "on", url, error: "" });
        finish();
        resolve();
      };
      const finish = () => {
        startup.removeEventListener("abort", fail);
        child.removeListener("exit", fail);
        child.removeListener("error", fail);
        child.stdout?.removeListener("data", onData);
        child.stderr?.removeListener("data", onData);
        child.stdout?.resume();
        child.stderr?.resume();
      };
      child.stdout?.on("data", onData);
      child.stderr?.on("data", onData);
      child.once("exit", fail);
      child.once("error", fail);
      startup.addEventListener("abort", fail, { once: true });
      if (startup.aborted) fail();
    }).catch(async (error: unknown) => { await run.close?.(); throw error; });
  }

  private registerTunnelExit(child: ChildProcess, run: { abort: AbortController; close?: () => Promise<void> }) {
    child.on("error", () => {});
    child.once("exit", () => {
      if (!run.abort.signal.aborted && this.state.tunnel.status === "on") {
        this.active.delete("tunnel");
        this.update("tunnel", { status: "failed", url: "", error: "The link ended. Start it again to get a new address." });
        void run.close?.();
      }
    });
  }

  private forward(origin: URL, allowed: (host: string) => boolean, stopped: AbortSignal, https = false): Server {
    return createServer((incoming, outgoing) => {
      const host = incoming.headers.host ?? "";
      const pathname = incoming.url ?? "";
      if (stopped.aborted || !passwordIsSet() || !allowed(host) || !pathname.startsWith("/") || /^\/[\\/]/.test(pathname)) {
        outgoing.writeHead(403).end("Phone access is unavailable.");
        return;
      }
      const address = new URL(pathname, origin);
      if (address.origin !== origin.origin) { outgoing.writeHead(403).end(); return; }
      const remoteOrigin = (https ? "https://" : "http://") + host;
      if (incoming.headers.origin && incoming.headers.origin !== remoteOrigin) { outgoing.writeHead(403).end(); return; }
      const headers = { ...incoming.headers, host: origin.host };
      for (const name of Object.keys(headers)) if (/^(?:x-forwarded-|x-thirdeye-|forwarded$|upgrade$|connection$|proxy-)/.test(name)) delete (headers as Record<string, unknown>)[name];
      if (headers.origin) headers.origin = origin.origin;
      if (headers.referer?.startsWith(remoteOrigin + "/")) headers.referer = origin.origin + headers.referer.slice(remoteOrigin.length);
      const upstream = request(address, { method: incoming.method, headers, signal: stopped }, (reply) => {
        const responseHeaders = { ...reply.headers };
        if (responseHeaders.location?.startsWith(origin.origin + "/")) responseHeaders.location = remoteOrigin + responseHeaders.location.slice(origin.origin.length);
        if (https && responseHeaders["set-cookie"]) responseHeaders["set-cookie"] = responseHeaders["set-cookie"].map((cookie) =>
          /;\s*secure\b/i.test(cookie) ? cookie : cookie + "; Secure");
        outgoing.writeHead(reply.statusCode ?? 502, responseHeaders);
        reply.on("error", () => outgoing.destroy());
        reply.pipe(outgoing);
      });
      upstream.on("error", () => {
        if (outgoing.headersSent) outgoing.destroy();
        else outgoing.writeHead(502).end("Could not reach 3rdEye.");
      });
      incoming.on("error", () => upstream.destroy());
      outgoing.once("close", () => upstream.destroy());
      incoming.pipe(upstream);
    });
  }

  private async cloudflared(signal: AbortSignal): Promise<string> {
    const target = downloads[process.platform + "-" + process.arch];
    if (!target) throw new AgentError("A phone link is unavailable on this kind of computer.");
    const [asset, hash] = target;
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const file = path.join(this.root, "cloudflared-" + version + (process.platform === "win32" ? ".exe" : ""));
    if (!ownedPath(this.root, file)) throw new AgentError("The link program is outside 3rdEye’s folder.");
    if (existsSync(file)) return file;
    const temp = await mkdtemp(path.join(this.root, ".download-"));
    try {
      const download = path.join(temp, "download");
      await verifiedDownload("https://github.com/cloudflare/cloudflared/releases/download/" + version + "/cloudflared-" + asset, download, hash, signal);
      let executable = download;
      if (asset.endsWith(".tgz")) {
        const tar = program("tar");
        if (!tar || (await commandOutput({ file: tar, args: ["-xf", download, "-C", temp] }, signal)).code) throw new AgentError("Could not unpack the phone link program.");
        executable = path.join(temp, "cloudflared");
      }
      await chmod(executable, 0o700);
      signal.throwIfAborted();
      await rename(executable, file);
      return file;
    } finally { await rm(temp, { recursive: true, force: true }); }
  }
}

function closeServer(server: Server) {
  return new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}
