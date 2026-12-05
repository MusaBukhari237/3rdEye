#!/usr/bin/env node
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { isBuiltin } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { readManifest, isToolPath } from "./manifest.mjs";

const [action, directory = ".", ...extra] = process.argv.slice(2);
const root = path.resolve(directory);
const isolated = extra.length === 1 && extra[0] === "--isolated";
const read = async (dir) => readManifest(JSON.parse(await readFile(path.join(dir, "tool.json"), "utf8")));

async function check(dir) {
  const manifest = await read(dir);
  const files = [manifest.page?.entry, manifest.setup?.entry, manifest.server, manifest.cover,
    ...manifest.widgets?.map((widget) => widget.entry) ?? [], ...manifest.screenshots ?? []];
  if (manifest.icon.includes(".")) files.push(manifest.icon);
  for (const file of files.filter(Boolean)) {
    let current = dir;
    for (const part of file.split("/")) {
      current = path.join(current, part);
      if ((await lstat(current)).isSymbolicLink()) throw new Error(`Replace the link at ${file} with a file.`);
    }
    if (!(await lstat(current)).isFile()) throw new Error(`Add the file at ${file}.`);
  }
  return manifest;
}

async function copySource(source, dest, skip) {
  await mkdir(dest, { recursive: true });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    if (!isToolPath(entry.name) || skip.has(entry.name)) continue;
    if (entry.isSymbolicLink()) throw new Error(`Replace the link at ${entry.name} with a file.`);
    const from = path.join(source, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) await copySource(from, to, skip);
    else if (entry.isFile() && !/\.[cm]?tsx?$/.test(entry.name)) await cp(from, to);
  }
}

function insideSource(src, identity) {
  const source = realpathSync(src);
  return {
    name: "tool-source-only",
    setup(build) {
      build.onResolve({ filter: /.*/ }, async (args) => {
        if (args.pluginData === "checked") return;
        if (args.path === "@thirdeye/tool-sdk") return { path: identity };
        if (isBuiltin(args.path) && build.initialOptions.platform === "node") return { path: args.path, external: true };
        if (!args.path.startsWith(".") && args.kind !== "entry-point") {
          return { errors: [{ text: "Bundle this dependency before adding the tool: " + args.path }] };
        }
        const result = await build.resolve(args.path, {
          resolveDir: args.resolveDir, kind: args.kind, importer: args.importer, pluginData: "checked",
        });
        if (result.errors.length) return { errors: result.errors };
        const relative = path.relative(source, realpathSync(result.path));
        if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
          return { errors: [{ text: "Keep imports inside the tool's src folder." }] };
        }
        return { path: result.path, warnings: result.warnings };
      });
    },
  };
}

async function bundle() {
  const manifest = await read(root);
  const src = path.join(root, "src");
  const temp = await mkdtemp(path.join(root, ".tool-build-"));
  try {
    await copySource(root, temp, new Set([path.basename(temp), "dist", "src", "node_modules", "package.json"]));
    await copySource(src, temp, new Set(["node_modules", "server.mjs"]));
    const identity = fileURLToPath(new URL("./index.mjs", import.meta.url));
    const imports = isolated ? { plugins: [insideSource(src, identity)], tsconfigRaw: {} } : { alias: { "@thirdeye/tool-sdk": identity } };
    const inputs = new Set([manifest.page?.entry, manifest.setup?.entry, ...manifest.widgets?.map((item) => item.entry) ?? []]);
    const scripts = new Set();
    for (const file of inputs) {
      if (!file) continue;
      const htmlFile = path.join(temp, file);
      let html = await readFile(htmlFile, "utf8");
      html = html.replace(/(<script\b[^>]*\bsrc=["'])([^"'?#]+\.[cm]?tsx?)(["'])/g, (tag, before, url, after) => {
        if (url.startsWith("/")) return tag;
        const relative = path.posix.normalize(path.posix.join(path.posix.dirname(file), url));
        if (!isToolPath(relative) || relative.startsWith("../")) throw new Error("Keep scripts inside src.");
        scripts.add(relative);
        return before + url.replace(/\.[cm]?tsx?$/, ".js") + after;
      });
      await writeFile(htmlFile, html);
    }
    if (scripts.size) await build({
      absWorkingDir: src, entryPoints: [...scripts], outbase: ".", outdir: temp,
      ...imports, bundle: true, platform: "browser", format: "esm", target: "es2022",
    });
    if (manifest.server) {
      const base = path.join(src, manifest.server.replace(/\.mjs$/, ""));
      const candidates = [`${base}.ts`, `${base}.mjs`, `${base}.js`];
      let entry;
      for (const candidate of candidates) {
        if ((await lstat(candidate).catch(() => null))?.isFile()) { entry = candidate; break; }
      }
      if (!entry) throw new Error(`Add ${manifest.server.replace(/\.mjs$/, ".ts")} in src.`);
      await build({ entryPoints: [entry], outfile: path.join(temp, manifest.server), ...imports,
        bundle: true, platform: "node", format: "esm", target: "node22",
        // Older packages inside the bundle still ask for Node's own modules with require().
        banner: { js: 'import { createRequire as __toolRequire } from "node:module"; const require = __toolRequire(import.meta.url);' } });
    }
    await check(temp);
    const dist = path.join(root, "dist");
    await rm(dist, { recursive: true, force: true });
    await rename(temp, dist);
    console.log(`Built ${manifest.name} in dist.`);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

async function scaffold() {
  const id = path.basename(root);
  const name = id.split("-").map((word) => word[0]?.toUpperCase() + word.slice(1)).join(" ");
  const manifest = readManifest({
    id, name, version: "1.0.0", app: "3.0.0", tagline: `Open ${name} in 3rdEye.`, about: name, author: "3rdEye",
    icon: "sparkles", tint: "#2453d6", category: "work", page: { entry: "ui/index.html", label: name }, permissions: [],
  });
  await mkdir(root);
  await mkdir(path.join(root, "src/ui"), { recursive: true });
  await writeFile(path.join(root, "tool.json"), JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
  await writeFile(path.join(root, "src/ui/index.html"), `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name}</title>
<link rel="stylesheet" href="/t/kit/v1.css">
<script src="/t/kit/v1.js"></script>
<main class="te-page"><section class="te-card" style="padding: 1.5rem"><h1>${name}</h1></section></main>
</html>
`, { flag: "wx" });
  console.log(`Created ${name}. Run thirdeye-tool build "${directory}" to build it.`);
}

try {
  if (extra.length && !(isolated && action === "build")) throw new Error("Usage: thirdeye-tool build|check|new [folder]");
  if (action === "build") await bundle();
  else if (action === "check") {
    const dist = path.join(root, "dist");
    const manifest = await check((await lstat(path.join(dist, "tool.json")).catch(() => null))?.isFile() ? dist : root);
    console.log(`${manifest.name} is ready.`);
  } else if (action === "new" && directory !== ".") await scaffold();
  else throw new Error("Usage: thirdeye-tool build|check|new [folder]");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
