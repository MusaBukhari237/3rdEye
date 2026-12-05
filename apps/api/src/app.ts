import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { desktopChatRoutes } from "./aichats/desktop.js";
import type { AppContext, Module } from "./context.js";
import { Files, MAX_UPLOAD_BYTES } from "./core/files.js";
import { Skills } from "./core/skills.js";
import { HttpError } from "./errors.js";
import { dataRoutes } from "./http/data.js";
import { eventRoutes } from "./http/events.js";
import { memoryRoutes } from "./http/memory.js";
import { bearerAuth } from "./http/util.js";
import { Live } from "./live.js";
import { NoteConflict } from "./memory/vault.js";
import { createAppsModule } from "./modules/apps.js";
import { createAgentsModule } from "./modules/agents.js";
import { createCapturesModule } from "./modules/captures.js";
import { createChatModule } from "./modules/chat.js";
import { createConnectModule } from "./modules/connect.js";
import { createHeartbeatModule } from "./modules/heartbeat.js";
import { createImporterModule } from "./modules/importer.js";
import { createMemoryModule } from "./modules/memory.js";
import { createNoticesModule } from "./modules/notices.js";
import { createToolsModule } from "./modules/tools.js";
import { createYoursModule } from "./modules/yours.js";
import { TodoThumbs } from "./thumbs/queue.js";

const BODY_LIMIT = 2 * 1024 * 1024;

/** Everything a module may use. Services are put in place as their modules are created. */
export function createContext(base: Pick<AppContext, "config" | "db" | "vault" | "secrets" | "logger">): AppContext {
  return {
    ...base, live: new Live(), files: new Files(base.db, base.config.dataDir), skills: new Skills(base.config.mcpToken),
  } as unknown as AppContext;
}

/** In this order: a module may use the services of the ones before it when it is created, and all of them once started. */
export function createModules(ctx: AppContext): Module[] {
  const thumbs = new TodoThumbs(ctx);
  const onTodoSaved = thumbs.schedule.bind(thumbs);
  const modules = [
    createNoticesModule, createAppsModule, createAgentsModule, createChatModule,
    (ctx: AppContext) => createHeartbeatModule(ctx, onTodoSaved), createCapturesModule,
    createToolsModule, createImporterModule, createConnectModule, createYoursModule,
  ].map((create) => create(ctx));
  return [createMemoryModule(ctx, { onTodoSaved }), ...modules, thumbs.module(), { routes: dataRoutes({ ...ctx, onTodoSaved }) }];
}

export function createApp(ctx: AppContext, modules: Module[], options: { pingMs?: number } = {}): Hono {
  const app = new Hono();
  const skills = ctx.skills as Skills;
  for (const module of modules) if (module.skills) skills.add(module.skills);

  const limit = (maxSize: number) => bodyLimit({ maxSize, onError: (c) => c.json({ error: "The request is too large" }, 413) });
  const normalLimit = limit(BODY_LIMIT);
  const uploadLimit = limit(MAX_UPLOAD_BYTES + 64 * 1024);
  const authenticate = bearerAuth(ctx.config.apiToken);

  app.get("/health", (c) => c.json({ ok: true }));
  // Agents and other AI apps use their own tokens here; the app's API token is not accepted.
  app.all("/mcp", normalLimit, (c) => skills.handle(c.req.raw));

  app.use("*", async (c, next) => {
    // Tool files carry a signed address instead (see docs/TOOLS.md).
    if (c.req.path === "/mcp" || c.req.path === "/health" || (c.req.method === "GET" && c.req.path === "/apps/return") || c.req.path.startsWith("/t/")) return next();
    return authenticate(c, next);
  });
  app.use("*", (c, next) => {
    if (c.req.path === "/mcp") return next();
    return (c.req.method === "POST" && c.req.path === "/files" ? uploadLimit : normalLimit)(c, next);
  });

  app.route("/", eventRoutes(ctx.live, options.pingMs));
  app.route("/", memoryRoutes(ctx));
  app.route("/", (ctx.files as Files).routes());
  app.route("/", desktopChatRoutes(ctx));
  for (const module of modules) if (module.routes) app.route("/", module.routes);

  app.notFound((c) => c.json({ error: "Not found" }, 404));
  app.onError((error, c) => {
    if (error instanceof NoteConflict) return c.json({ error: error.message, current: error.current }, 409);
    if (error instanceof HttpError) return c.json({ error: error.message }, error.status);
    ctx.logger.error(`${c.req.method} ${c.req.path} failed`, error);
    return c.json({ error: "Internal server error" }, 500);
  });
  return app;
}
