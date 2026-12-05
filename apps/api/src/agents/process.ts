import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

export type Command = { file: string; args: string[] };

export function program(name: string): string | undefined {
  const names = process.platform === "win32" ? [name + ".exe", name + ".cmd", name + ".bat"] : [name];
  for (const dir of (process.env.PATH ?? "").split(path.delimiter).filter(Boolean)) {
    for (const candidate of names) {
      const file = path.resolve(dir, candidate);
      if (existsSync(file) && statSync(file).isFile()) return file;
    }
  }
}

export function startProcess(command: Command, options: { cwd?: string; env?: NodeJS.ProcessEnv } = {}): ChildProcessWithoutNullStreams {
  const { file, args } = command;
  const processOptions = { ...options, windowsHide: true, detached: process.platform !== "win32" };
  if (process.platform === "win32" && /\.(?:cmd|bat)$/i.test(file)) {
    // Only fixed arguments and app-owned paths go through cmd.exe. Reject shell expansion.
    if ([file, ...args].some((arg) => /["%!\r\n]/.test(arg))) throw new Error("This program path contains an unsupported character");
    return spawn(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", '"' + [file, ...args].map((arg) => '"' + arg + '"').join(" ") + '"'],
      { ...processOptions, windowsVerbatimArguments: true });
  }
  return spawn(file, args, processOptions);
}

export function killTree(child: ChildProcess): Promise<void> {
  const pid = child.pid;
  if (!pid) return Promise.resolve();
  if (process.platform === "win32") return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    const killer = spawn(path.join(process.env.SystemRoot ?? "C:/Windows", "System32", "taskkill.exe"),
      ["/pid", String(pid), "/t", "/f"], { windowsHide: true, stdio: "ignore" });
    killer.once("error", () => { child.kill(); resolve(); });
    killer.once("close", () => { if (child.exitCode === null) child.kill(); resolve(); });
  });
  try { process.kill(-pid, "SIGKILL"); } catch { child.kill(); }
  return Promise.resolve();
}

export async function commandOutput(command: Command, signal: AbortSignal, options?: Parameters<typeof startProcess>[1]): Promise<{ code: number; text: string }> {
  signal.throwIfAborted();
  const child = startProcess(command, options);
  return new Promise((resolve, reject) => {
    let text = "";
    const append = (chunk: Buffer) => { text = (text + chunk.toString()).slice(-32_000); };
    const abort = () => { void killTree(child).finally(() => reject(signal.reason)); };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    child.stdin.on("error", () => {});
    child.stdin.end();
    child.once("error", reject);
    child.once("close", (code) => {
      signal.removeEventListener("abort", abort);
      if (!signal.aborted) resolve({ code: code ?? 1, text });
    });
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
}

export function inside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return !!rel && !path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + path.sep);
}

export function ownedPath(root: string, target: string): boolean {
  if (!inside(root, target)) return false;
  const realRoot = realpathSync(root);
  let current = target;
  while (!existsSync(current)) current = path.dirname(current);
  return current === root ? realRoot === path.resolve(root) : inside(realRoot, realpathSync(current));
}
