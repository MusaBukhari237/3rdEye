import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readlinkSync, readdirSync,
  realpathSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const output = path.resolve(process.env.THIRDEYE_STANDALONE_OUT ?? path.join(import.meta.dirname, "dist"));
const web = path.join(root, "apps/web");
const nextDir = path.join(web, ".next/standalone-build");
const api = path.join(output, "api");
const requireSourceApi = createRequire(path.join(root, "apps/api/package.json"));

function run(args, env = {}) {
  const result = spawnSync("pnpm", args, {
    cwd: root, stdio: "inherit", env: { ...process.env, ...env }, shell: process.platform === "win32",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}

function rewriteLinks(bundle, mapTarget) {
  const links = [];
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        const original = path.resolve(dir, readlinkSync(file));
        const target = mapTarget(original);
        const relative = path.relative(bundle, target);
        if (relative.startsWith("..") || path.isAbsolute(relative) || !existsSync(target)) {
          throw new Error(`Bundled dependency is missing: ${path.relative(bundle, file)}`);
        }
        links.push({
          file, target, directory: statSync(file).isDirectory(),
        });
      } else if (entry.isDirectory()) {
        walk(file);
      }
    }
  }
  walk(bundle);
  for (const { file, target, directory } of links) {
    unlinkSync(file);
    if (process.platform !== "win32" || !directory) {
      symlinkSync(path.relative(path.dirname(file), target), file, directory ? "dir" : "file");
    }
  }
  return process.platform === "win32" ? links.filter(({ directory }) => directory).map(({ file, target }) => [
    path.relative(output, file), path.relative(output, target),
  ]) : [];
}

mkdirSync(path.join(web, ".next"), { recursive: true });
writeFileSync(path.join(web, ".next/standalone-tsconfig.json"), JSON.stringify({
  extends: "../tsconfig.json",
  compilerOptions: { baseUrl: ".." },
}));
if (!process.argv.includes("--api-only") && !process.argv.includes("--skip-web-build")) {
  run(["--filter", "@thirdeye/web", "build"], { THIRDEYE_BUILD_STANDALONE: "1" });
}
run(["--filter", "@thirdeye/api", "build"]);
rmSync(api, { recursive: true, force: true });
run(["--config.inject-workspace-packages=true", "--config.node-linker=hoisted",
  "--filter", "@thirdeye/api", "deploy", "--prod", api]);
// Deploy supplies the locked dependency graph. The only API application files needed at runtime are its build and package type.
for (const entry of readdirSync(api)) {
  if (entry === "node_modules") continue;
  const target = path.resolve(api, entry);
  if (path.dirname(target) !== api) throw new Error("Invalid API build path.");
  rmSync(target, { recursive: true, force: true });
}
writeFileSync(path.join(api, "package.json"), JSON.stringify({ type: "module" }));
cpSync(path.join(root, "apps/api/dist"), path.join(api, "dist"), { recursive: true });
const { build } = createRequire(requireSourceApi.resolve("tsup"))("esbuild");
await build({
  stdin: { contents: 'export { desktopSnapshot } from "./index.ts";', resolveDir: path.join(root, "apps/api/src/aichats") },
  outfile: path.join(api, "dist/desktop-reader.mjs"),
  bundle: true, packages: "external", platform: "node", target: "node22", format: "esm",
});
const requireApi = createRequire(path.join(api, "package.json"));
const Database = requireApi("better-sqlite3");
new Database(":memory:").close();
const prebuilds = path.join(realpathSync(path.join(api, "node_modules/better-sqlite3")), "prebuilds");
if (existsSync(prebuilds)) {
  for (const file of readdirSync(prebuilds)) {
    if (file.endsWith(".node") && !file.startsWith(`${process.platform}-${process.arch}.`)) {
      unlinkSync(path.join(prebuilds, file));
    }
  }
}
const apiLinks = rewriteLinks(api, (target) => target);
writeFileSync(path.join(output, "api-links.json"), JSON.stringify(apiLinks));

if (!process.argv.includes("--api-only")) {
  const webOutput = path.join(output, "web");
  rmSync(webOutput, { recursive: true, force: true });
  cpSync(path.join(nextDir, "standalone"), webOutput, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (file) => !/^\.env(?:\.|$)/i.test(path.basename(file)),
  });
  const app = path.join(webOutput, "apps/web");
  cpSync(path.join(web, "public"), path.join(app, "public"), { recursive: true });
  cpSync(path.join(nextDir, "static"), path.join(app, ".next/standalone-build/static"), { recursive: true });
  cpSync(realpathSync(path.join(web, "node_modules/bcryptjs")), path.join(app, "node_modules/bcryptjs"), { recursive: true });
  const manifest = JSON.parse(readFileSync(path.join(nextDir, "required-server-files.json"), "utf8"));
  writeFileSync(path.join(app, "standalone-config.json"), JSON.stringify(manifest.config));
  const nextStandalone = path.join(nextDir, "standalone");
  const webLinks = rewriteLinks(webOutput, (target) => {
    if (target.startsWith(webOutput + path.sep)) return target;
    if (target.startsWith(nextStandalone + path.sep)) return path.join(webOutput, path.relative(nextStandalone, target));
    return path.join(webOutput, path.relative(root, target));
  });
  writeFileSync(path.join(output, "web-links.json"), JSON.stringify(webLinks));
}
for (const name of ["launch.mjs", "request.mjs", "bundle-links.mjs", "read-ai-chats.mjs"]) {
  copyFileSync(path.join(import.meta.dirname, name), path.join(output, name));
}
cpSync(path.join(root, "packages/tool-sdk/kit"), path.join(output, "tool-kit"), { recursive: true });

const toolsDir = path.join(root, "tools");
const bundledTools = path.join(output, "tools");
rmSync(bundledTools, { recursive: true, force: true });
if (existsSync(toolsDir)) {
  for (const tool of readdirSync(toolsDir, { withFileTypes: true })) {
    if (!tool.isDirectory()) continue;
    const source = path.join(toolsDir, tool.name);
    const target = path.join(bundledTools, tool.name);
    if (existsSync(path.join(source, "package.json"))) run(["--filter", `./tools/${tool.name}`, "run", "--if-present", "build"]);
    if (!existsSync(path.join(source, "dist", "tool.json"))) continue;
    cpSync(path.join(source, "dist"), path.join(target, "dist"), { recursive: true });
  }
}
