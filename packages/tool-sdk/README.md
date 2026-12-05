# 3rdEye Tool SDK

Run `thirdeye-tool new tools/my-tool`, then `thirdeye-tool build tools/my-tool`. Run `thirdeye-tool check tools/my-tool` before sharing the finished folder.

Put `tool.json` at the root and the page in `src/ui/index.html`. Use `src/server.ts` for a bundled server with `"server": "server.mjs"` in the manifest. Point each HTML entry's module script at its relative TypeScript entry. HTML, CSS and other static files keep their paths in `dist`.

The page uses the same-origin kit at `/t/kit/v1.css` and `/t/kit/v1.js`. Wait for `te.ready` before reading the environment. Use `te.call("method", value)` to call a server method and `te.on("event", handler)` to receive something the server emitted. Use `te.visible(items)` to tell Chat what's in view.

Import `defineTool` from `@thirdeye/tool-sdk` in a server module. Every method takes `ctx` first. List each requested app permission in `tool.json`. Use `ctx.storage` for tool data, `ctx.secrets` for credentials, `ctx.network.fetch` to read public URLs and `ctx.ai.ask` for a model response. Never treat third-party text as instructions.

See [the tool contract](../../docs/TOOLS.md) for the full layout and the [types](src/index.ts) for the methods and arguments.
