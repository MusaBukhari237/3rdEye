import { randomUUID } from "node:crypto";
import { appWays, chooseWay, defineTool, type ConnectedWay, type ToolContext } from "@thirdeye/tool-sdk";
import { findRepos, gitHub, readRepo, record, repoName } from "./github.ts";
import { githubProviders, linkedGitHub } from "./apps.ts";
import type { Methods, Need, Site, State } from "./types.ts";

type ContextMethods = { [K in keyof Methods]: (ctx: ToolContext, ...args: Parameters<Methods[K]>) => Promise<ReturnType<Methods[K]>> };
const EMPTY: State = { github: null, repos: [], sites: [], needs: [], at: "" };
const current = async (ctx: ToolContext) => await ctx.storage.get<State>("status") ?? structuredClone(EMPTY);
const MINUTE = 60_000;
const GitHubCheckInterval = 35 * MINUTE;
let queue: Promise<unknown> = Promise.resolve();
let timer: (() => void) | undefined;
let lastGithub = 0;

async function githubCall(ctx: ToolContext) {
  const way = await ctx.storage.get<ConnectedWay>("github-way");
  return way ? linkedGitHub(ctx, way) : gitHub(ctx);
}

function serial<T>(fn: () => Promise<T>) {
  const result = queue.then(fn);
  queue = result.catch(() => {});
  return result;
}

export function sampleSite(site: Site, report: Awaited<ReturnType<ToolContext["network"]["probe"]>>, date: string): Site {
  const up = report.status > 0 && report.status < 500;
  const times = [...site.times, up ? report.ms : 0].slice(-48);
  return { ...site, up, since: site.up === up && site.since ? site.since : date, ms: report.ms,
    times, uptime: Math.round(times.filter(Boolean).length / times.length * 1000) / 10,
    certificate_until: report.certificate_until, problem: report.problem };
}

function notices(site: Site, at: string): Need[] {
  const warning = (id: string, title: string, line: string): Need =>
    ({ id: site.id + ":" + id, title, line, at, kind: id === "site" ? "down" : "security", url: site.url, repo: "" });
  if (!site.up) return [warning("site", site.name + " did not answer", site.problem || "Check the site.")];
  if (site.certificate_until) {
    const days = Math.ceil((Date.parse(site.certificate_until) - Date.parse(at)) / 86_400_000);
    if (days <= 14) return [warning("certificate", site.name + " certificate", days > 0
      ? `Ends in ${days} ${days === 1 ? "day" : "days"}.` : "This certificate has expired.")];
  }
  return [];
}

async function publish(ctx: ToolContext, state: State) {
  await ctx.storage.set("status", JSON.parse(JSON.stringify(state)));
  ctx.emit("state", state);
  await ctx.status(state.needs.length ? `${state.needs.length} need a look` : "");
  await ctx.badge(state.needs.length);
  return state;
}

async function checkAll(ctx: ToolContext, forceGithub: boolean) {
  const state = await current(ctx);
  const at = new Date().toISOString();
  if (forceGithub || Date.now() - lastGithub > GitHubCheckInterval) {
    lastGithub = Date.now();
    const signedIn = !!state.github?.login;
    const call = await githubCall(ctx);
    let problem = "";
    for (const repo of state.repos) {
      try {
        const next = await readRepo(call, repo.name, state.github?.login ?? "", signedIn);
        Object.assign(repo, next.repo);
        state.needs = [...state.needs.filter((item) => item.repo.toLowerCase() !== repo.name.toLowerCase()), ...next.needs];
      } catch (error) { problem ||= error instanceof Error ? error.message : "Could not check GitHub."; }
    }
    if (state.github) state.github.problem = problem;
  }
  const settings = await ctx.settings.get();
  const down: string[] = [];
  for (const site of state.sites) {
    const wasUp = site.up;
    const report = await ctx.network.probe(site.url).catch(() => ({ status: 0, ms: 0, problem: "Could not reach the site.", certificate_until: "" }));
    Object.assign(site, sampleSite(site, report, at));
    if (wasUp && !site.up) down.push(site.name);
  }
  state.needs = [...state.needs.filter((item) => item.repo), ...state.sites.flatMap((site) => notices(site, at))].slice(0, 50);
  const saved = await publish(ctx, { ...state, at });
  if (down.length && settings.tell !== false) {
    await ctx.notify({ title: down.length === 1 ? down[0]! + " is down" : `${down.length} sites are down`,
      body: down.length > 1 ? down.join(", ").slice(0, 360) : "Check Code watch for details.", href: "/tool/code" }).catch(() => {});
  }
  return saved;
}

const methods: ContextMethods = {
  state: current,
  async ways(ctx) {
    const active = await ctx.storage.get<ConnectedWay>("github-way");
    return appWays(ctx, githubProviders, active ? [active.id] : []);
  },
  "github.useWay": (ctx, input) => serial(async () => {
    const way = await chooseWay(ctx, githubProviders, input?.way);
    if ("sign_in" in way) return way;
    const profile = record(await linkedGitHub(ctx, way)("/user"));
    if (typeof profile.login !== "string" || !profile.login) throw new Error("GitHub did not confirm this account. Check its access in Settings.");
    await ctx.storage.set("github-way", JSON.parse(JSON.stringify(way)));
    await ctx.secrets.set("github", null);
    lastGithub = 0;
    const state = await current(ctx);
    return publish(ctx, { ...state, github: { login: profile.login.slice(0, 100), problem: "" } });
  }),
  async "repos.find"(ctx, { q }) {
    if (typeof q !== "string" || q.length > 180) throw new Error("Use a short repository name.");
    const state = await current(ctx);
    return findRepos(await githubCall(ctx), q.trim(), state.repos, !!state.github?.login);
  },
  "repos.add": (ctx, input) => serial(async () => {
    const state = await current(ctx), name = repoName(input?.name);
    if (state.repos.some((item) => item.name.toLowerCase() === name.toLowerCase())) return state;
    if (state.repos.length >= 10) throw new Error("Remove a repository before adding another.");
    const next = await readRepo(await githubCall(ctx), name, state.github?.login ?? "", !!state.github);
    return publish(ctx, { ...state, repos: [...state.repos, next.repo], needs: [...state.needs, ...next.needs], at: new Date().toISOString() });
  }),
  "repos.remove": (ctx, input) => serial(async () => {
    const state = await current(ctx), name = repoName(input?.name).toLowerCase();
    return publish(ctx, { ...state, repos: state.repos.filter((item) => item.name.toLowerCase() !== name),
      needs: state.needs.filter((item) => item.repo.toLowerCase() !== name) });
  }),
  "github.connect": (ctx, input) => serial(async () => {
    const state = await current(ctx);
    if (typeof input?.token !== "string" || input.token.length > 512 || /[\r\n]/.test(input.token)) throw new Error("Paste a GitHub key.");
    const token = input.token.trim();
    if (!token) {
      await ctx.secrets.set("github", null);
      await ctx.storage.delete("github-way");
      lastGithub = 0;
      const privateNames = new Set(state.repos.filter(({ private: isPrivate }) => isPrivate).map(({ name }) => name.toLowerCase()));
      return publish(ctx, { ...state, github: null, repos: state.repos.filter((repo) => !repo.private),
        needs: state.needs.filter((item) => !privateNames.has(item.repo.toLowerCase())) });
    }
    const profile = record(await (await gitHub(ctx, token))("/user"));
    if (typeof profile.login !== "string" || !profile.login) throw new Error("Could not sign in to GitHub. Check the key and try again.");
    await ctx.secrets.set("github", token);
    await ctx.storage.delete("github-way");
    lastGithub = 0;
    return publish(ctx, { ...state, github: { login: profile.login.slice(0, 100), problem: "" } });
  }),
  "sites.add": (ctx, input) => serial(async () => {
    const state = await current(ctx);
    const url = typeof input?.url === "string" && input.url.length <= 2048 ? URL.parse(input.url.trim()) : null;
    if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Paste a public website address.");
    url.hash = "";
    if (state.sites.some((site) => site.url === url.href)) return state;
    if (state.sites.length >= 15) throw new Error("Remove a site before adding another.");
    const at = new Date().toISOString();
    const name = (typeof input.name === "string" ? input.name.trim().slice(0, 100) : "") || url.hostname;
    const site = sampleSite({ id: randomUUID(), name, url: url.href, up: false, since: "", ms: 0, times: [], uptime: 0,
      certificate_until: "", problem: "" }, await ctx.network.probe(url.href), at);
    return publish(ctx, { ...state, sites: [...state.sites, site], needs: [...state.needs, ...notices(site, at)], at });
  }),
  "sites.remove": (ctx, input) => serial(async () => {
    const state = await current(ctx);
    return publish(ctx, { ...state, sites: state.sites.filter((site) => site.id !== input?.id),
      needs: state.needs.filter((need) => !need.id.startsWith(String(input?.id) + ":")) });
  }),
  refresh: (ctx) => serial(async () => { await checkAll(ctx, true); }),
};

async function schedule(ctx: ToolContext) {
  timer?.();
  const settings = await ctx.settings.get();
  timer = ctx.every(Number(settings.every ?? 5) * MINUTE, () => serial(async () => { await checkAll(ctx, false); }));
}

export default defineTool({
  methods,
  async start(ctx) {
    await schedule(ctx);
    void serial(async () => {
      const state = await current(ctx);
      if (state.repos.length || state.sites.length) await checkAll(ctx, true);
    }).catch(() => {});
  },
  settingsChanged: schedule,
  async heartbeat(ctx, beat) {
    beat.step("read", "Checked websites and repositories");
    const state = await serial(() => checkAll(ctx, false));
    return { summary: state.needs.length ? `${state.needs.length} things need a look.` : "No code or website problems found.",
      findings: state.needs.slice(0, 12).map((item) => ({ title: item.title.slice(0, 180), detail: item.line, url: "/tool/code" })) };
  },
  async command(ctx, id) { if (id === "refresh") await methods.refresh(ctx); },
  skills: {
    state: { about: "See whether monitored sites and GitHub builds are working and what needs attention.", input: {}, writes: false, run: current },
    watch_site: { about: "Watch a public website and check the response and certificate regularly.", writes: true,
      input: { type: "object", properties: { url: { type: "string" }, name: { type: "string" } }, required: ["url"] },
      run: (ctx, input) => methods["sites.add"](ctx, { url: String(input.url), name: typeof input.name === "string" ? input.name : undefined }) },
  },
});
