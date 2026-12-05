import { constants, lstatSync, readFileSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { isToolPath } from "../../../../packages/tool-sdk/manifest.mjs";
import type { Skill } from "../context.js";
import { badRequest, notFound } from "../errors.js";
import { safeFile } from "./assets.js";
import { toolID } from "./calls.js";
import type { ToolHost } from "./host.js";
import type { ToolInstall } from "./install.js";

const filename = z.string().refine(isToolPath, "Use a file inside the tool folder.");
const contents = z.string().max(170_000);
const files = z.record(filename, contents).refine((files) => Object.keys(files).length > 0 && Object.keys(files).length <= 30);
const input = { id: toolID };

const GUIDE = `Build it with tool_create, tool_write, tool_read, tool_check and tool_enable. Write it, check it, fix what the check says, then enable it (the owner is asked then). Give it only the access it needs. Afterwards open it with app_open {href:"/tool/<id>"} and say in a line what it does.

Make it beautiful and simple, for someone who isn't technical: one clear job, big friendly type, few words, no settings that could be guessed. Handle loading, empty (say what to do first) and errors in plain words. It must look like the rest of 3rdEye in light and dark and on a phone.

SDK reference:
- tool.json needs id (lowercase with dashes), name, version and app (for example "1.0.0" and "3.0.0"), tagline (70 characters max), about, author, icon (name such as "sparkles"), tint (#rrggbb), category (inbox, knowledge, work, life, system), and permissions. Add page: {entry:"ui/index.html",label:"…"}, widgets with {id,title,entry,size} and optional setup: {entry}, settings, commands, server: "server.mjs" and heartbeat: {label}.
- Write static UI files directly in ui/. Link /t/kit/v1.css and /t/kit/v1.js before your own same-folder JavaScript. No inline scripts or external network calls from the page. Use te-page, te-card with te-pad (cards have no room inside by themselves), te-tile, te-btn, te-btn-primary, te-field, te-chip and te-empty. Wait for te.ready. Read te.settings.get(), call te.call("method", input), listen with te.on("event", fn), and optionally publish context with te.visible([{kind:"item",id,title}]).
- The server is one ES module with export default { start(ctx), methods: { name(ctx, input) {} }, settingsChanged(ctx), command(ctx, id), heartbeat(ctx, beat) {}, skills: { name: { about, input, writes, run(ctx,input) {} } } }. Bundle dependencies before using them or use standard JavaScript. The server can call ctx.storage.get/set/delete/list, ctx.secrets.get/set, ctx.settings.get/set, ctx.every(ms, fn), ctx.emit(event, data), ctx.ai.ask({text,json,files}), ctx.network.fetch(url) and ctx.notify({title,body,href}). Use encrypted secrets for credentials. A heartbeat returns {summary,findings:[{title,detail,url}]}.
- Permissions: todos:read/write, memory:read/write, captures:read/write, ai, ai:media, ai:image, notify, files, chat, network, browser, run, apps, mail:read. Use exact entries, for example "todos:read". This permission is required for ctx.todos.list(). ctx.todos.add/update needs "todos:write". For less access, store private data in ctx.storage.

Kit classes: te-page (the page, with room for 3rdEye's own bars), te-board + te-hero (one big colour card: style="--a:#0a5fe0", with an h2, a p and te-nums), te-col, te-grid (style="--min:18rem"), te-card, te-tile, te-item (a row: icon, div with b and p, time), te-tag with te-hot/te-warm/te-cool/te-good, te-btn, te-btn-primary, te-btn-float, te-icon-btn, te-seg (buttons with aria-pressed), te-search, te-switch, te-field, te-empty, te-sheet (a <dialog>), te-rise (appears softly; style="--i:2" for order). Colours are variables: --fg, --muted, --accent, --surface, --line, --solid, --lime. te.icon("calendar") gives an svg, te.logo("Netflix") gives {name,color,src}.

A page that looks right, to start from (ui/index.html; the same head for widgets, with the content straight in body and no te-page):
<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Plants</title>
<link rel="stylesheet" href="/t/kit/v1.css"><link rel="stylesheet" href="style.css"><script src="/t/kit/v1.js"></script></head>
<body><main class="te-page"><div class="te-board">
<section class="te-hero te-rise" style="--a:#0f7a5a;--turn:35"><p>Today</p><h2 id="title">Two plants are thirsty.</h2><div><button class="te-btn-primary" id="done">I watered them</button></div><div class="te-nums"><span><b>6</b> plants</span><span><b>12</b> days in a row</span></div></section>
<div class="te-col" id="list"><div class="te-card te-who te-rise" style="--i:1"><div><div class="te-who-top"><b>Monstera</b><time>Today</time></div><p>Likes a lot of light.</p></div></div></div>
</div></main><script type="module" src="page.js"></script></body></html>
The picture people see first is the te-hero: put the one thing that matters there, big. Draw with simple inline SVG shapes and soft gradients, rounded, no thin outlines. Every number or bar moves when it changes (transition 0.5s cubic-bezier(.22,1,.36,1)). A Today card is small: one number or one line, and one button.`;


export function madeSkills(host: ToolHost, installer: ToolInstall): Skill[] {
  const root = installer.sources.made;
  const folder = (id: string) => {
    if (!toolID.safeParse(id).success) throw badRequest("Use lowercase letters, numbers and dashes for the tool ID.");
    return path.join(root, id);
  };
  const ensure = async (original: string, nested: string[]) => {
    let current = original;
    for (const part of ["", ...nested]) {
      current = path.join(current, part);
      await mkdir(current, { recursive: true, mode: 0o700 });
      const stat = lstatSync(current);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw badRequest("The tool folder contains a link.");
    }
    return current;
  };
  const write = async (dir: string, name: string, content: string) => {
    if (!isToolPath(name)) throw badRequest("Use a file inside the tool folder.");
    const parts = name.split("/");
    const leaf = parts.pop()!;
    const parent = await ensure(dir, parts);
    const target = path.join(parent, leaf);
    const before = lstatSync(target, { throwIfNoEntry: false });
    if (before && (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1)) throw badRequest("Replace the link with a regular file.");
    const temporary = path.join(parent, `.write-${randomUUID()}`);
    try {
      await writeFile(temporary, content, { flag: constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, mode: 0o600 });
      await rename(temporary, target);
    } finally { await rm(temporary, { force: true }); }
  };

  return [
    { name: "tool_list", about: "List tools already added to 3rdEye.", input: {}, writes: false,
      run: async () => host.list().map(({ id, manifest, enabled, state, problem, needs_setup, status_line }) => ({ id, name: manifest.name, about: manifest.tagline, enabled, state, problem, needs_setup, status_line }))  },
    { name: "tool_guide", about: "How to build a tool for 3rdEye: a page, cards on Today, background work, skills. Read this before making or changing one.", input: {}, writes: false,
      run: async () => GUIDE },
    { name: "tool_create", about: "Create a new tool draft. Pass a new lowercase id and a map of relative file paths to text.",
      input: { ...input, files }, writes: true,
      run: async ({ id, files }, who) => {
        who.signal?.throwIfAborted();
        const target = folder(id as string);
        await ensure(root, []);
        await mkdir(target, { mode: 0o700 }).catch(() => { throw badRequest("A draft already uses this ID. Pick a new one or edit the existing draft."); });
        for (const [name, content] of Object.entries(files as Record<string, string>)) await write(target, name, content);
        return { id, files: Object.keys(files as object) };
      } },
    { name: "tool_write", about: "Write one file in a tool draft, such as tool.json or ui/index.html.",
      input: { ...input, path: filename, content: contents }, writes: true,
      run: async ({ id, path: name, content }, who) => {
        who.signal?.throwIfAborted();
        const draft = folder(id as string);
        if (!lstatSync(draft, { throwIfNoEntry: false })?.isDirectory()) throw notFound("Tool draft");
        await ensure(root, []);
        await write(draft, name as string, content as string);
        return { id, path: name };
      } },
    { name: "tool_read", about: "Read one file in a tool draft.",
      input: { ...input, path: filename }, writes: false,
      run: async ({ id, path: name }) => {
        const file = safeFile(folder(id as string), name as string);
        if (!file || lstatSync(file).size > 170_000) throw notFound("Draft file");
        return readFile(file, "utf8");
      } },
    { name: "tool_check", about: "Check a tool draft and report the access it needs before turning it on.",
      input, writes: false,
      run: async ({ id }, who) => installer.sources.withPackage({ source: "made", id: id as string },
        ({ manifest, warnings, size, fingerprint }) => ({ manifest, warnings, size, fingerprint }), who.signal) },
    { name: "tool_enable", about: "Ask the owner before adding a checked tool draft. Use the fingerprint from tool_check.",
      input: { ...input, fingerprint: z.string().regex(/^[a-f0-9]{64}$/) }, writes: true, risky: true,
      question: ({ id }) => {
        const file = safeFile(folder(String(id)), "tool.json");
        let manifest: { name?: string; tagline?: string; permissions?: string[] } = {};
        try { manifest = JSON.parse(file ? readFileSync(file, "utf8") : "{}"); } catch { /* The check says so. */ }
        return { title: `Add the tool “${manifest.name ?? id}”?`, detail: [manifest.tagline, manifest.permissions?.length ? `It may use: ${manifest.permissions.join(", ").replaceAll(":read", " (look)").replaceAll(":write", " (change)")}` : "It uses nothing of yours."].filter(Boolean).join("\n") };
      },
      run: async ({ id, fingerprint }, who) => {
        if (host.records.find(id as string)) return host.setEnabled(id as string, true);
        await installer.installNow({ source: "made", id: id as string }, fingerprint as string, undefined, who.signal);
        return host.info(host.records.get(id as string));
      } },
  ];
}
