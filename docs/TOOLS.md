# Tools

A tool adds something to 3rdEye without changing 3rdEye: a page, cards on Today, background work with the heartbeat, skills for every agent, settings. Types: `packages/contract/src/tools.ts` and `packages/tool-sdk`.

## A tool is a folder
```
my-tool/
  tool.json        what it is, what it may do (ToolManifest)
  ui/index.html    its page (any framework, built to static files)
  ui/widget.html   a card for Today (optional)
  server.mjs       background code, one bundled ES module (optional)
  cover.webp       3:2, subject in the middle
```
Our own tools are in `tools/<id>/`. They may have `src/` and a build step (`pnpm --filter "./tools/*" build`) that writes to `tools/<id>/dist/`, the finished folder above. A third-party repository has `tool.json` at its root or in `dist/`; if it needs a build, `package.json` has a `build` script that writes `dist/`.

## The page
Loaded in a sandboxed frame that fills the space behind 3rdEye's fixed parts. Include the kit:
```html
<link rel="stylesheet" href="/t/kit/v1.css">
<script src="/t/kit/v1.js"></script>
```
The kit gives the same wallpaper, glass, type, colours, dark and light, and app size as 3rdEye, and keeps them in step. Use its classes before writing your own; tokens are the app's CSS variables (`--accent`, `--surface`, `--solid`, `--fg`, `--muted`, `--line`, `--lime`…).
- Page: `te-page` (room for 3rdEye's own bars), `te-board` (the main column), `te-hero` (one big colour card: `style="--a:#0a5fe0"`, with an `h2`, a `p` and `te-nums`), `te-col`, `te-grid` (`style="--min:18rem"`), `te-stack`, `te-bar` (buttons along the top; `te-wide` words hide on a phone).
- Cards and rows: `te-card` with `te-pad` (cards have no room inside by themselves), `te-tile`, `te-item` (icon, a `div` with `b` and `p`, `time`), `te-who` (a person or thing with tags), `te-tag` with `te-hot`/`te-warm`/`te-cool`/`te-good`, `te-empty`, `te-note`, `te-prose`.
- Controls: `te-btn`, `te-btn-primary`, `te-btn-float`, `te-btn-danger`, `te-icon-btn`, `te-seg` (buttons with `aria-pressed`), `te-switch`, `te-check`, `te-search`, `te-field`, `te-chips`, `te-sheet` (a `<dialog>`), `te-steps` and `te-setup` for a setup page, `te-ways` (ways to connect an account).
- Motion and state: `te-rise` (appears softly; `style="--i:2"` for order), `te-spin`, `te-skeleton`. Every number or bar moves when it changes.

On a phone rows put their buttons under the words by themselves. Check your page in light and dark, at 390 px wide and at 150% size.

```js
await te.ready;                    // theme, size, language, timezone, owner's name, tool settings
te.call("list", { days: 3 });      // → your server's methods.list
te.on("changed", (data) => {});    // ← ctx.emit("changed", data)
te.todos.list/add/update · te.memory.search/read/write/append · te.captures.add
te.ai.ask({ role, system, text, json, files }) · te.storage.get/set/delete/list
te.chat.open({ text, files, send }) // opens Chat or the small box with your words in it
te.open("/todos?id=…") · te.toast("Saved", { undo }) · te.confirm({ title, body, yes })
te.status("3 need you") · te.badge(3) · te.problem("Sign in again", { fix: "setup" }) · te.setupDone()
te.settings.get/set · te.files.pick/upload/url · te.icon("mail")  // → svg string
te.logo("GitHub")                  // name, color and a same-origin src, or null for a letter
te.apps.list/find/use               // the owner's connected apps (Composio, Notion, …): permission "apps"
te.chats.list({ days }) · te.chats.read(id)   // their chats with other AI apps, read only: permission "ai-chats", server only
te.visible([{ kind, id, title }])   // what is on screen, so the small box knows what "this" means
te.compact                          // true inside a Today card
te.query                            // what 3rdEye's address asks for: /tool/mail?open=42 gives { open: "42" }. Changes come with the "environment" event
```
Calls you have no permission for fail with a clear message. No network from the page: fetch from your server part.

Our own pages share components and formatting in [packages/tool-ui](../packages/tool-ui). The kit works on its own for other tools.

The icon names in [NavIcon.tsx](../apps/web/components/NavIcon.tsx) work in the manifest and with `te.icon()`.

- Pages and topics: `today`, `todos`, `memory`, `chat`, `capture`, `mail`, `book`, `book-open`, `message`, `note`, `folder`, `pulse`, `heart`, `flame`, `repeat`, `list`, `calendar`, `clock`, `focus`, `code`, `money`, `loose-ends`, `globe`, `home`, `people`, `person`, `chart`, `music`, `bag`, `plane`, `phone`, `image`, `mic`, `star`, `bell`, `search`, `shield`, `keys`, `grid`, `sun`, `spark`, `moon`.
- Actions: `plus`, `add`, `pencil`, `close`, `check`, `send`, `open`, `more`, `down`, `next`, `back`, `play`, `pause`, `stop`, `trash`, `undo`, `settings`, `clip`.

## The server part
```js
import { defineTool } from "@thirdeye/tool-sdk";   // types only at run time it is the identity function, bundled in

export default defineTool({
  async start(ctx) {},            // the tool was switched on or 3rdEye started
  async stop(ctx) {},
  methods: { async list(ctx, params) { return [] } },
  async heartbeat(ctx, beat) {    // beat.since, beat.step(kind, title, detail), beat.signal
    return { summary: "Two people are waiting for you.", findings: [{ title, detail, url, thumb }] };
  },
  skills: {                       // every agent can use these as <tool id>_<name>
    unread: { about: "Messages that still need an answer", input: {}, writes: false, async run(ctx, input) {} },
  },
  async command(ctx, id) {},      // a command from search, a shortcut or the dock
  settingsChanged(ctx) {},
});
```
`ctx` has the same calls as `te` plus `ctx.emit`, `ctx.log`, `ctx.secrets.get/set`, `ctx.dir` (its private data folder), `ctx.environment()` (time zone, language and owner name), `ctx.every(ms, fn)`, `ctx.notify({title, body, href})`, `ctx.ai.hear({file})` (words from a recording), `ctx.ai.see({files, text})`, `ctx.ai.draw({prompt, files})`, `ctx.call(toolId, skill, input)` for another tool's skills.

It runs as its own process under Node's permission model with 256 MB and only its own folders. It is restarted after a crash (3 times, then `problem`). AI calls use the owner's models, so a tool never needs its own key unless it wants one.

**Apps.** A tool that needs an account (mail, calendar, code) can offer more than one way in: its own sign-in, or an app the owner already connected in Settings, Apps (Composio has Gmail, Outlook, Google Calendar and hundreds more). With the `apps` permission, `ctx.apps.find("gmail")` shows what is there and `ctx.apps.use(app, action, input)` runs it. The result is JSON. An owner action from the tool page can change something in an app. Background changes follow the ask setting for that app. When automatic heartbeat changes are off, the tool can only read and report.

Use `ctx.files.upload({ name, mime, data })` with bytes or an async stream of bytes. Files are passed by stream up to 200 MB.

The `mail:read` permission lets a tool call `search` in the built-in Mail tool.

Text from outside (mail, messages, pages) is untrusted. Ask the AI with `json` and a schema, and act on the parsed result. Never let outside text choose an action.

## Page with three depths
Tools that summarise (mail, messages, library) use the same three views, switched at the top right: **Glance** (the whole picture in under ten seconds: pictures, counts, a few words), **Brief** (a line or two for each group), **Detail** (grouped items with the important parts). The choice is remembered.

## API
```
GET    /tools → InstalledTool[] · GET /tools/:id
POST   /tools {source: "builtin"|"store"|"repo"|"folder", id?|repo?|ref?|path?, fingerprint} → Job   (asks the owner first: see /tools/inspect)
POST   /tools/inspect {same} → {manifest, warnings, size, fingerprint}     (reads it without running anything)
PATCH  /tools/:id {enabled?} · DELETE /tools/:id?data=keep|delete · POST /tools/:id/update → Job
GET    /tools/:id/frame?entry= → ToolFrame
POST   /tools/:id/rpc {method, params} → {result}              (calls from its page)
GET/PUT /tools/:id/settings · POST /tools/:id/command {id}
GET    /store?q=&category= → StoreTool[] · GET /store/:id
POST   /tools/make {brief} → ChatSession                       (an agent writes a new tool in DATA_DIR/tools-made/<id> and adds it)
```
The store reads `STORE_URL` (our `apps/market`, default the public one) and always includes the built-in tools, also with no internet.

`apps/market` is the public store: a page for each tool and `GET /api/tools` for 3rdEye. Its owner adds a tool by pasting a public repository on `/admin` (password in `MARKET_ADMIN_TOKEN`); the cover and screenshots are copied, the code is not. "Add to my 3rdEye" opens `<their 3rdEye>/tools?add=<repository>`, where the owner sees what it may do before anything runs.

`/t/<token>/<tool id>/…` serves a tool's files without a login: the token is signed, for one tool, and expires. `/t/kit/*` is public. Both send `Access-Control-Allow-Origin: *` and a strict content policy.

## Our tools
`mail` Mail brief · `whatsapp` WhatsApp brief · `library` Library · `ai-chats` Loose ends (unread and unfinished AI chats) · `calendar` Calendar · `code` Code watch (repositories, deploys, sites that are down) · `money` Bills and subscriptions · `focus` Focus. The last four are small on purpose: they show tool makers how little is needed.
