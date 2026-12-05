import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";

// Windows' own tar. The GNU tar of Git Bash reads "C:" as a host name and cannot open zip files.
const tar = path.join(process.env.SystemRoot ?? "C:/Windows", "System32/tar.exe");

const desktop = import.meta.dirname;
const cache = path.resolve(process.env.THIRDEYE_DESKTOP_CACHE ?? path.join(desktop, "bundle"));
const server = path.join(cache, "server");
const standalone = path.resolve(desktop, "../standalone");

const nodeRelease = {
  name: "node.zip",
  url: "https://nodejs.org/dist/v22.23.5/node-v22.23.5-win-x64.zip",
  sha256: "4a191082e9706866830379d577d2cc8a50c776fcd9436a8d061b063ed0d9a0e3",
};
const gitRelease = {
  name: "mingit.zip",
  url: "https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2/MinGit-2.56.1.2-64-bit.zip",
  sha256: "e9a9cad9be796c049d2bf709aadb728d85615011675b8e0c67548bda66f30d28",
};

function run(executable, args) {
  const result = spawnSync(executable, args, { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${executable} exited with status ${result.status}`);
}

async function checksum(file) {
  const hash = createHash("sha256");
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest("hex");
}

async function download(release) {
  const file = path.join(cache, release.name);
  if (!existsSync(file) || await checksum(file) !== release.sha256) {
    run("curl.exe", ["--fail", "--silent", "--show-error", "--location", "--retry", "2", "--output", file, release.url]);
  }
  if (await checksum(file) !== release.sha256) throw new Error(`Checksum mismatch for ${release.name}`);
  return file;
}

if (process.platform !== "win32" || process.arch !== "x64") throw new Error("The Windows desktop bundle requires x64 Windows.");
mkdirSync(cache, { recursive: true });
if (!process.argv.includes("--skip-server-build")) run(process.execPath, [path.join(standalone, "build.mjs")]);
const [nodeZip, gitZip] = await Promise.all([download(nodeRelease), download(gitRelease)]);
rmSync(server, { recursive: true, force: true });
cpSync(path.resolve(process.env.THIRDEYE_STANDALONE_OUT ?? path.join(standalone, "dist")), server, {
  recursive: true,
  filter: (file) => !lstatSync(file).isSymbolicLink(),
});
const runtime = "node-v22.23.5-win-x64";
run(tar, ["-xf", nodeZip, "-C", cache, `${runtime}/node.exe`, `${runtime}/LICENSE`, `${runtime}/npm.cmd`, `${runtime}/node_modules/npm`]);
copyFileSync(path.join(cache, runtime, "node.exe"), path.join(server, "node.exe"));
copyFileSync(path.join(cache, runtime, "LICENSE"), path.join(server, "NODE-LICENSE"));
copyFileSync(path.join(cache, runtime, "npm.cmd"), path.join(server, "npm.cmd"));
cpSync(path.join(cache, runtime, "node_modules/npm"), path.join(server, "node_modules/npm"), { recursive: true });
const git = path.join(server, "git");
mkdirSync(git);
run(tar, ["-xf", gitZip, "-C", git]);
