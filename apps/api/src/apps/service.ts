import { randomBytes, randomUUID } from "node:crypto";
import { auth, type OAuthClientProvider, type OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import { z } from "zod";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import type { AppLink } from "@thirdeye/contract/apps";
import type { AppContext, Who } from "../context.js";
import { HttpError } from "../errors.js";
import { CATALOG, types } from "./catalog.js";
import { AppConnection, safeFetch, type Target } from "./connection.js";
import { plainDisplay, safeDisplay } from "../agents/turn.js";
import { recordActivity } from "../repo/activity.js";

const toolkitAccount = z.object({ status: z.string().optional(), account: z.string().max(180).optional(),
  email: z.string().max(180).optional(), displayName: z.string().max(180).optional() }).nullish();
const toolkit = z.object({
  slug: z.string().regex(/^[a-z0-9_]{1,64}$/i), name: z.string().max(100),
  connection: z.object({ is_active: z.boolean().optional(), connected_account: toolkitAccount }).nullish(),
  connected_account: toolkitAccount,
});
const toolkitList = z.object({ items: z.array(toolkit).max(200) });
const toolkitQueries = {
  gmail: ["Gmail", "Read Gmail inbox messages"],
  outlook: ["Outlook", "Read Outlook mail and a calendar"],
  googlecalendar: ["Google Calendar", "List Google Calendar events"],
  github: ["GitHub", "Get the signed in GitHub user and list repositories"],
} as const;
const toolkitStates = z.object({ toolkit_connection_statuses: z.array(z.object({
  toolkit: z.string(), has_active_connection: z.boolean(),
  accounts: z.array(z.object({
    id: z.string().regex(/^[a-z0-9_-]{1,100}$/i), status: z.string(), alias: z.string().nullish(),
    user_info: z.object({ email: z.string().nullish(), mail: z.string().nullish(), user_principal_name: z.string().nullish() }).nullish(),
  })).nullish().catch(undefined),
})).max(100) });
function resultData(value: unknown): unknown {
  const envelope = z.object({ structuredContent: z.unknown().optional(),
    content: z.array(z.object({ text: z.string().optional() })).optional() }).parse(value);
  const body = envelope.structuredContent ?? JSON.parse(envelope.content?.[0]?.text ?? "{}");
  return body && typeof body === "object" && "data" in body ? body.data : body;
}

type OAuth = {
  redirect?: string;
  discovery?: OAuthDiscoveryState;
  client?: Awaited<ReturnType<OAuthClientProvider["clientInformation"]>>;
  tokens?: Awaited<ReturnType<OAuthClientProvider["tokens"]>>;
};
type Saved = { target: Target; oauth?: OAuth };
type Row = { id: string; link: string; secret: string; disabled: string };

export function changes(tool: Tool, input?: Record<string, unknown>, composio = false): boolean {
  if (composio && ["COMPOSIO_GET_TOOL_SCHEMAS", "GOOGLECALENDAR_EVENTS_LIST"].includes(tool.name)) return false;
  if (composio && /^COMPOSIO_(PROXY_EXECUTE|REMOTE_|MANAGE_CONNECTIONS)/i.test(tool.name)) return true;
  if (composio && /EXECUTE/i.test(tool.name)) {
    const inner = input?.tools;
    return !Array.isArray(inner) || !inner.length || inner.some((entry) =>
      !entry || typeof entry.tool_slug !== "string" ||
      !(entry.tool_slug.toUpperCase() === "GOOGLECALENDAR_EVENTS_LIST" || /^[A-Z0-9]+_(GET|LIST|SEARCH|FETCH|READ|LOOKUP)_/i.test(entry.tool_slug)) ||
      /(?:^|_)(SEND|WRITE|DELETE|CREATE|UPDATE|MARK|EXECUTE|REMOVE)(?:_|$)/i.test(entry.tool_slug));
  }
  if (tool.annotations?.destructiveHint === true) return true;
  if (tool.annotations?.readOnlyHint !== undefined) return !tool.annotations.readOnlyHint;
  const name = tool.name.replace(/([a-z])([A-Z])/g, "$1_$2");
  return !/^(get|list|search|fetch|read|lookup|describe)(?:[_ .-]|$)/i.test(name) ||
    /(?:^|[_ .-])(send|write|delete|create|update|mark|execute|remove)(?:[_ .-]|$)/i.test(name);
}

export class Apps {
  private readonly connections = new Map<string, AppConnection>();
  private readonly pending = new Map<string, { id: string; expires: number; finish(code: string): Promise<void> }>();
  constructor(private readonly ctx: AppContext) {}

  private rows() { return this.ctx.db.prepare("SELECT * FROM app_links ORDER BY rowid").all() as Row[]; }
  private row(id: string) {
    const row = this.ctx.db.prepare("SELECT * FROM app_links WHERE id = ?").get(id) as Row | undefined;
    if (!row) throw new HttpError(404, "That app is no longer connected.");
    return row;
  }
  private link(row: Row): AppLink { return JSON.parse(row.link); }
  private secret(row: Row): Saved { return JSON.parse(this.ctx.secrets.open(row.secret, "app:" + row.id)); }
  private seal(id: string, saved: Saved) { return this.ctx.secrets.seal(JSON.stringify(saved), "app:" + id); }
  private save(link: AppLink) {
    this.ctx.db.prepare("UPDATE app_links SET link = ? WHERE id = ?").run(JSON.stringify(link), link.id);
    this.ctx.live.changed("apps");
    return link;
  }
  private authProvider(id: string, redirect: string, state?: string, open?: (url: URL) => void): OAuthClientProvider {
    let verifier = "";
    const load = () => this.secret(this.row(id));
    const update = (patch: Partial<OAuth>) => {
      const saved = load();
      this.ctx.db.prepare("UPDATE app_links SET secret = ? WHERE id = ?").run(
        this.seal(id, { ...saved, oauth: { ...saved.oauth, ...patch, redirect } }), id);
    };
    return {
      redirectUrl: redirect,
      clientMetadata: { client_name: "3rdEye", redirect_uris: [redirect],
        grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" },
      state: () => state ?? randomBytes(32).toString("base64url"),
      clientInformation: () => load().oauth?.client,
      saveClientInformation: (client) => update({ client }),
      discoveryState: () => load().oauth?.discovery,
      saveDiscoveryState: (discovery) => update({ discovery }),
      tokens: () => load().oauth?.tokens,
      saveTokens: (tokens) => update({ tokens }),
      redirectToAuthorization: (url) => open?.(url),
      saveCodeVerifier: (value) => { verifier = value; },
      codeVerifier: () => verifier,
      invalidateCredentials(scope) {
        if (scope === "all" || scope === "client") update({ client: undefined });
        if (scope === "all" || scope === "tokens") update({ tokens: undefined });
        if (scope === "all" || scope === "discovery") update({ discovery: undefined });
        if (scope === "all" || scope === "verifier") verifier = "";
      },
    };
  }
  state() {
    const waiting = new Set([...this.pending.values()].filter((attempt) => attempt.expires > Date.now()).map((attempt) => attempt.id));
    return {
      types,
      links: this.rows().map((row) => this.link(row)).map((link): AppLink =>
        // A sign-in page that was closed, or forgotten.
        link.status === "connecting" && link.kind === "http" && !waiting.has(link.id) ? { ...link, status: "signed_out" } : link),
    };
  }
  summary() {
    const names = this.state().links.filter((link) => link.on && link.status === "ready").map((link) => {
      const inside = link.inside.filter((item) => item.connected).map((item) => item.name);
      return link.name.replace(/[\r\n]/g, " ") + (inside.length ? " (" + inside.join(", ") + ")" : "");
    });
    return names.length ? "Connected: " + names.join(", ").slice(0, 600) + ". Use apps_find, then apps_use." : "";
  }
  create(type: string, name: string | undefined, details: Target | undefined, key?: string) {
    const known = CATALOG.find((item) => item.id === type);
    if (!known && (type !== "custom" || !details)) throw new HttpError(400, "Choose an app or enter its address or command.");
    const target: Target = known ? { url: known.address, ...(key ? { headers: { [known.header ?? "authorization"]: known.header ? key : "Bearer " + key } } : {}) } : details!;
    let where: string;
    if ("url" in target) {
      let url: URL;
      try { url = new URL(target.url); } catch { throw new HttpError(400, "Enter a valid app address."); }
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash) {
        throw new HttpError(400, "Use an HTTP or HTTPS address and put passwords in the headers.");
      }
      where = url.origin;
    } else {
      where = "Program on this computer";
    }
    const id = randomUUID();
    const link: AppLink = { id, type, name: name ?? this.freeName(known?.name ?? "Custom app"), logo: known?.logo ?? name ?? "custom",
      on: true, status: "connecting", account: "", problem: "", where, kind: "url" in target ? "http" : "program",
      actions: 0, ask: "changes", inside: [], used_at: "" };
    this.ctx.db.prepare("INSERT INTO app_links (id, link, secret) VALUES (?, ?, ?)").run(id, JSON.stringify(link), this.seal(id, { target }));
    this.ctx.live.changed("apps");
    return link;
  }
  /** A second account of the same app needs a name of its own. */
  private freeName(name: string) {
    const taken = new Set(this.state().links.map((link) => link.name));
    let free = name;
    for (let n = 2; taken.has(free); n++) free = `${name} ${n}`;
    return free;
  }
  private async disconnect(id: string) {
    const connection = this.connections.get(id);
    this.connections.delete(id);
    await connection?.close();
  }
  async stop() { await Promise.all([...this.connections.keys()].map((id) => this.disconnect(id))); }
  async patch(id: string, patch: Partial<Pick<AppLink, "name" | "on" | "ask">>) {
    const link = this.link(this.row(id));
    const result = this.save({ ...link, ...patch, status: patch.on === false ? "off" : patch.on && !link.on ? "connecting" : link.status });
    if (patch.on === false) {
      for (const [state, attempt] of this.pending) if (attempt.id === id) this.pending.delete(state);
      await this.disconnect(id);
    }
    return result;
  }
  async remove(id: string) {
    this.row(id);
    this.ctx.db.prepare("DELETE FROM app_links WHERE id = ?").run(id);
    for (const [state, attempt] of this.pending) if (attempt.id === id) this.pending.delete(state);
    await this.disconnect(id);
    this.ctx.live.changed("apps");
  }
  async signIn(id: string, redirect: string) {
    const link = this.link(this.row(id));
    const { target } = this.secret(this.row(id));
    if (!link.on || !("url" in target)) throw new HttpError(400, "Turn on a browser app before signing in.");
    const state = randomBytes(32).toString("base64url");
    for (const [key, attempt] of this.pending) {
      if (attempt.id === id || attempt.expires < Date.now()) this.pending.delete(key);
    }
    let url: URL | undefined;
    const oauth = this.authProvider(id, redirect, state, (value) => { url = value; });
    try {
      // Start with initialize so a resource metadata challenge can guide discovery.
      const probe = new AppConnection(target, { ...oauth, tokens: () => undefined });
      try { await probe.list(); } finally { await probe.close(); }
    } catch { /* A browser authorization challenge ends the probe. */ }
    if (!url) {
      try { await auth({ ...oauth, tokens: () => undefined }, { serverUrl: target.url, fetchFn: safeFetch(target) }); }
      catch (error) {
        this.ctx.logger.warn(`Sign-in to ${link.name} didn't start: ${error instanceof Error ? error.message.slice(0, 200) : "unknown"}`);
        throw new HttpError(400, link.type === "composio" || link.type === "custom" ? "The sign-in page didn't open. Try again, or use a key."
          : `${link.name} doesn't let new apps in right now. You can connect it through Composio.`);
      }
    }
    if (!url || !["https:", "http:"].includes(url.protocol)) throw new HttpError(400, "The app did not offer a sign-in page.");
    if (url.origin !== target.privateOrigin) await assertAuthorization(url);
    for (const [key, attempt] of this.pending) if (attempt.id === id) this.pending.delete(key);
    this.pending.set(state, { id, expires: Date.now() + 600_000, finish: async (code) => {
      const result = await auth(oauth, { serverUrl: target.url, authorizationCode: code, fetchFn: safeFetch(target) });
      if (result !== "AUTHORIZED") throw new Error();
      await this.disconnect(id);
      if ((await this.check(id)).status !== "ready") throw new Error();
    } });
    return { link: this.save({ ...this.link(this.row(id)), status: "connecting", problem: "" }), url: url.toString() };
  }
  async returned(state: string, code: string) {
    const attempt = this.pending.get(state);
    this.pending.delete(state);
    if (!attempt || attempt.expires < Date.now() || !code) throw new HttpError(400, "Sign-in expired. Start again from Apps.");
    try { await attempt.finish(code); }
    catch { throw new HttpError(400, "Could not finish sign-in. Start again from Apps."); }
  }
  private connection(row: Row) {
    if (!this.link(row).on) throw new HttpError(400, "Turn this app on first.");
    let connection = this.connections.get(row.id);
    if (!connection) {
      const { target, oauth } = this.secret(row);
      connection = new AppConnection(target, oauth?.redirect ? this.authProvider(row.id, oauth.redirect) : undefined);
      this.connections.set(row.id, connection);
    }
    return connection;
  }
  async check(id: string) {
    const row = this.row(id);
    if (!this.link(row).on) return this.link(row);
    try {
      const connection = this.connection(row);
      const tools = await connection.list();
      const link = this.link(this.row(id));
      let inside = link.inside;
      let listed = false;
      const listToolkits = tools.find((tool) => tool.name === "COMPOSIO_LIST_TOOLKITS");
      if (link.type === "composio" && listToolkits && !(JSON.parse(row.disabled) as string[]).includes(listToolkits.name)) {
        try {
          const value = await connection.use(listToolkits.name, {});
          const parsed = toolkitList.safeParse(resultData(value));
          if (parsed.success) inside = parsed.data.items.map((item) => {
            const account = item.connection?.connected_account ?? item.connected_account;
            return {
              id: item.slug.toLowerCase(), name: this.clean(row, item.name).replace(/[\r\n]/g, " "), logo: item.slug.toLowerCase(),
              connected: item.connection?.is_active ?? account?.status?.toLowerCase() === "active",
              account: this.clean(row, account?.email ?? account?.account ?? account?.displayName ?? ""),
            };
          });
          listed = parsed.success;
        } catch { /* Some Composio endpoints do not provide an account list. */ }
      }
      const discover = tools.find((tool) => tool.name === "COMPOSIO_SEARCH_TOOLS");
      const missing = Object.entries(toolkitQueries).filter(([slug]) => !listed || slug === "gmail" || slug === "outlook" ||
        !inside.some((item) => item.id.toLowerCase() === slug));
      if (link.type === "composio" && discover && missing.length &&
          !(JSON.parse(row.disabled) as string[]).includes(discover.name)) {
        try {
          const result = await connection.use(discover.name, {
            queries: missing.map(([, [, use_case]]) => ({ use_case })),
            session: { generate_id: true },
          });
          const parsed = toolkitStates.safeParse(resultData(result));
          if (parsed.success) {
            const discovered = parsed.data.toolkit_connection_statuses.flatMap((item) => {
              const key = item.toolkit.toLowerCase();
              if (!missing.some(([slug]) => slug === key)) return [];
              const accounts = item.accounts?.filter((account) => account.status.toLowerCase() === "active").map((account) => ({
                id: account.id,
                label: this.clean(row, account.user_info?.email || account.user_info?.mail || account.user_info?.user_principal_name || account.alias || "").replace(/[\r\n]/g, " ").slice(0, 180),
              }));
              return [{ id: key, name: toolkitQueries[key as keyof typeof toolkitQueries][0], logo: key,
                connected: item.has_active_connection, accounts: accounts ?? [] }];
            });
            const updated = new Map(inside.map((item) => [item.id.toLowerCase(), item]));
            for (const item of discovered) updated.set(item.id, { ...updated.get(item.id), ...item });
            inside = [...updated.values()];
          }
        } catch { /* Account details are optional when the link only exposes direct actions. */ }
      }
      const current = this.link(this.row(id));
      return current.on ? this.save({ ...current, inside, status: "ready", actions: tools.length, problem: "" }) : current;
    } catch (error) {
      const link = this.link(this.row(id));
      const signedOut = error instanceof Error && error.name === "UnauthorizedError";
      return link.on ? this.save({ ...link, status: signedOut ? "signed_out" : "error",
        problem: signedOut ? "Sign in again to use this app." : "Could not reach the app. Check its settings and try again." }) : link;
    }
  }
  private clean(row: Row, text: string) { return this.redactor(row)(text); }
  private redactor(row: Row) {
    const { target, oauth } = this.secret(this.row(row.id));
    const values = "url" in target ? [...Object.values(target.headers ?? {}), ...new URL(target.url).searchParams.values()]
      : [...Object.values(target.env ?? {}), ...target.args ?? []];
    for (const item of [oauth?.tokens, oauth?.client]) {
      if (item) for (const [key, value] of Object.entries(item)) {
        if (/token$|secret$/.test(key) && typeof value === "string") values.push(value);
      }
    }
    values.sort((a, b) => b.length - a.length);
    return (text: string) => values.reduce((out, value) => {
      if (!value) return out;
      const bare = value.replace(/^Bearer\s+/i, "");
      const forms = new Set([value, bare, JSON.stringify(value).slice(1, -1), JSON.stringify(bare).slice(1, -1)]);
      for (const form of forms) if (form) out = out.replaceAll(form, "[hidden]");
      return out;
    }, text);
  }
  private async tools(row: Row) {
    try { return await this.connection(row).list(); }
    catch { throw new HttpError(502, "Could not list actions. Check or sign in to the app in Settings."); }
  }
  async connect(id: string, app: string, who?: Who) {
    const row = this.row(id);
    const link = this.link(row);
    if (link.type !== "composio") throw new HttpError(400, "Choose a Composio account first.");
    const action = "COMPOSIO_MANAGE_CONNECTIONS";
    if (!(await this.actions(id)).some((entry) => entry.name === action && entry.on)) {
      throw new HttpError(400, "This Composio account does not offer that connection action.");
    }
    if (who) {
      await who.policy!.before!({ name: "apps_connect", about: "Connect " + app + " in " + link.name,
        input: {}, writes: true, risky: true, question: () => ({ title: `Connect ${app} in ${link.name}?`, detail: "You sign in on their own page." }), async run() {} }, { app });
      who.signal?.throwIfAborted();
    }
    const result = await this.connection(this.row(id)).use(action, { toolkits: [app] }, who?.signal);
    const encoded = JSON.stringify(result);
    const matches = encoded.replaceAll('\\"', '"').match(/https:\/\/connect\.composio\.dev\/link\/[a-z0-9_-]+/gi);
    if (!matches?.length) throw new HttpError(400, "Composio did not return a sign-in link. Check Connect Apps in Composio.");
    const activity = recordActivity(this.ctx.db, { actor: who?.actor ?? "me", kind: "app", action: "update",
      title: link.name + ": Started sign-in for " + app, ref: id }, {});
    this.ctx.live.changed("activity");
    return { url: matches[0], ...(who ? { activity_id: activity.id } : {}) };
  }
  async actions(id: string) {
    const row = this.row(id);
    const disabled: string[] = JSON.parse(row.disabled);
    return (await this.tools(row)).map((tool) => ({
      name: this.clean(row, tool.name), title: this.clean(row, tool.title ?? tool.name),
      about: this.clean(row, tool.description ?? "").slice(0, 400),
      changes: changes(tool, undefined, this.link(row).type === "composio"), on: !disabled.includes(tool.name),
    }));
  }
  async setAction(id: string, name: string, on: boolean) {
    if (!(await this.actions(id)).some((action) => action.name === name)) throw new HttpError(404, "That action is unavailable.");
    const disabled = new Set<string>(JSON.parse(this.row(id).disabled));
    if (on) disabled.delete(name); else disabled.add(name);
    this.ctx.db.prepare("UPDATE app_links SET disabled = ? WHERE id = ?").run(JSON.stringify([...disabled]), id);
    this.ctx.live.changed("apps");
    return this.actions(id);
  }
  async find(q: string) {
    const words = q.toLowerCase().match(/[a-z0-9]+/g) ?? [];
    const lists = await Promise.allSettled(this.rows().filter((row) => this.link(row).on).map(async (row) => {
      const link = this.link(row);
      const off: string[] = JSON.parse(row.disabled);
      const tools = (await this.tools(row)).filter((tool) => !off.includes(tool.name));
      const matches = tools.map((tool) => {
        const title = this.clean(row, (tool.title ?? tool.name).slice(0, 200));
        const name = this.clean(row, tool.name);
        const about = this.clean(row, tool.description ?? "").slice(0, 300);
        const text = (title + " " + name + " " + link.name).toLowerCase();
        const score = words.reduce((sum, word) => sum + (text.includes(word) ? 4 : about.toLowerCase().includes(word) ? 1 : 0), 0);
        return { score, row, tool, app: link.id, name, title, about };
      });
      const search = tools.find((tool) => tool.name === "COMPOSIO_SEARCH_TOOLS");
      const execute = tools.find((tool) => tool.name === "COMPOSIO_MULTI_EXECUTE_TOOL");
      if (q.trim() && link.type === "composio" && link.status === "ready" && search && execute) {
        try {
          const result = await this.connection(row).use(search.name, { queries: [{ use_case: q }], session: { generate_id: true } });
          matches.push({ score: words.length * 4 + 1, row, tool: execute, app: link.id, name: execute.name,
            title: "Matching actions in " + link.name, about: this.clean(row, safeDisplay(result)).slice(0, 6500) });
        } catch { /* The normal action list is still available. */ }
      }
      return matches;
    }));
    return lists.flatMap((list) => list.status === "fulfilled" ? list.value : []).filter(({ score }) => !words.length || score > 0)
      .sort((a, b) => b.score - a.score).slice(0, 12).map(({ app, name, title, about, tool, row }) =>
        ({ app, action: name, title, about, input_schema: this.clean(row, JSON.stringify(tool.inputSchema)).slice(0, 3500) }));
  }
  private toolResult(row: Row, result: unknown, activity?: string) {
    const hideKey = /token|password|secret|authorization|api.?key|credential|cookie/i;
    const hideInline = /\b(?:Bearer\s+|sk-(?:proj-)?|s_)[a-z0-9_.-]{16,}/gi;
    const clean = this.redactor(row);
    const redact = (value: unknown, depth = 0, field = ""): unknown => {
      if (depth > 50) throw new HttpError(413, "The app's reply has too many levels.");
      if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
      if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) =>
        [clean(key), hideKey.test(key) && !/^next_?page_?token$/i.test(key) ? "[hidden]" : redact(item, depth + 1, key)]));
      if (typeof value !== "string") return value;
      if (field === "text" && /^\s*[\[{]/.test(value)) {
        let decoded: unknown;
        try { decoded = JSON.parse(value); } catch { return clean(value).replace(hideInline, "[hidden]"); }
        return JSON.stringify(redact(decoded, depth + 1));
      }
      return clean(value).replace(hideInline, "[hidden]");
    };
    const value = redact(result);
    if (Buffer.byteLength(JSON.stringify(value ?? null)) > 1024 * 1024) {
      throw new HttpError(413, "The app returned too much at once. Ask for fewer items.");
    }
    return value && typeof value === "object" && !Array.isArray(value) && activity ? { ...value, activity_id: activity } : value;
  }

  use(id: string, action: string, input: Record<string, unknown>, who: Who) {
    return this.perform(id, action, input, who);
  }

  useTool(id: string, action: string, input: Record<string, unknown>, who: Who, ownerAction: boolean) {
    return this.perform(id, action, input, who, { ownerAction });
  }

  private async perform(id: string, action: string, input: Record<string, unknown>, who: Who, toolRequest?: { ownerAction: boolean }) {
    const row = this.row(id);
    const link = this.link(row);
    const connection = this.connection(row);
    const tool = (await this.tools(row)).find((entry) => entry.name === action);
    if (!tool || (JSON.parse(row.disabled) as string[]).includes(action)) throw new HttpError(404, "That action is unavailable.");
    const writes = changes(tool, input, link.type === "composio");
    const inner = link.type === "composio" && /EXECUTE/i.test(tool.name) && Array.isArray(input.tools)
      ? input.tools.slice(0, 5).flatMap((entry) => {
          if (typeof entry?.tool_slug !== "string") return [];
          if (entry.tool_slug.toUpperCase() === "GMAIL_SEND_EMAIL") {
            const to = entry.arguments?.recipient_email ?? entry.arguments?.to;
            return ["Send an email with Gmail" + (typeof to === "string" ? " to " + to.slice(0, 100) : "")];
          }
          return [entry.tool_slug.replaceAll("_", " ")];
        })
      : [];
    const description = this.clean(row, (inner.join(", ") || tool.title || tool.name).replaceAll("_", " ")).slice(0, 100);
    if (writes && who.readOnly) throw new HttpError(403, "This heartbeat can read the app. Turn on automatic changes to let it make changes.");
    if (writes && !toolRequest?.ownerAction) {
      const before = who.policy?.before;
      if ((!before || (!toolRequest && who.actor !== "chat")) && (!toolRequest || link.ask !== "never")) {
        throw new HttpError(403, "This action changes an app. Ask the owner in chat or make the change from its page.");
      }
      if (before && link.ask !== "never") {
        await before({ name: "apps_use", about: link.name + ": " + description, input: {}, writes: true, risky: true,
          question: () => ({ title: `${description} in ${link.name}?`, detail: this.clean(row, plainDisplay(input)).slice(0, 1400) }), async run() {} }, {});
      }
    }
    who.signal?.throwIfAborted();
    const latest = this.row(id);
    if (!this.link(latest).on || (JSON.parse(latest.disabled) as string[]).includes(action) || this.connections.get(id) !== connection) {
      throw new HttpError(409, "The app settings changed. Try again.");
    }
    const result = await connection.use(action, input, who.signal);
    this.save({ ...this.link(this.row(id)), used_at: new Date().toISOString(), status: "ready", problem: "" });
    const activity = writes ? recordActivity(this.ctx.db, { actor: who.actor, kind: "app", action: "update",
      title: link.name + ": " + description, ref: id }, {}) : undefined;
    if (activity) this.ctx.live.changed("activity");
    if (toolRequest) return this.toolResult(this.row(id), result, activity?.id);
    return { outside_data: this.clean(row, safeDisplay(result)),
      ...(activity ? { activity_id: activity.id } : {}) };
  }
}

async function assertAuthorization(url: URL) {
  if (url.protocol !== "https:" || url.username || url.password) throw new HttpError(400, "The app did not offer a secure sign-in page.");
}
