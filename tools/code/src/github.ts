import type { ToolContext } from "@thirdeye/tool-sdk";
import type { Need, Repo } from "./types.ts";

type Row = Record<string, unknown>;
export const record = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const list = (value: unknown) => Array.isArray(value) ? value.map(record) : [];
const string = (value: unknown, max = 240) => typeof value === "string" ? value.slice(0, max) : "";
const count = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : 0;
export type GitHub = (endpoint: string) => Promise<unknown>;

export const repoName = (value: unknown) => {
  const name = string(value, 250).trim().replace(/^https:\/\/github\.com\//i, "").replace(/\.git$|\/$/g, "");
  if (!/^[a-z0-9](?:[a-z0-9-]{0,38})\/[a-z0-9_.-]{1,100}$/i.test(name) || /\/\.\.?$/.test(name)) {
    throw new Error("Use a GitHub name such as owner/repository.");
  }
  return name;
};

export async function gitHub(ctx: ToolContext, token?: string): Promise<GitHub> {
  const key = token ?? await ctx.secrets.get("github");
  return async (endpoint) => {
    const url = new URL(endpoint, "https://api.github.com");
    if (url.origin !== "https://api.github.com") throw new Error("Use a GitHub repository.");
    const response = await fetch(url, {
      headers: { accept: "application/vnd.github+json", "user-agent": "3rdEye", ...(key ? { authorization: "Bearer " + key } : {}) },
      redirect: "error", signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(6500)]),
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 401) throw new Error("GitHub did not accept the key. Check it and try again.");
      if (response.status === 429 || (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0")) {
        throw new Error("GitHub is limiting checks for now. Try again later.");
      }
      if (response.status === 404) throw new Error("GitHub could not find that repository or this account cannot see it.");
      throw new Error("Could not read GitHub. Check the account's access and try again.");
    }
    let size = 0;
    const chunks: Uint8Array[] = [];
    const reader = response.body?.getReader();
    if (!reader) return null;
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 2_000_000) {
        await reader.cancel();
        throw new Error("GitHub returned too much to read at once.");
      }
      chunks.push(chunk.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  };
}

const check = (run: Row): Repo["build"] => run.status && run.status !== "completed" ? "running" :
  run.conclusion === "success" ? "ok" :
    ["failure", "timed_out", "action_required", "startup_failure"].includes(string(run.conclusion)) ? "failed" : "none";

export function commitDays(commits: unknown, now = Date.now()) {
  const day = 86_400_000;
  const first = Math.floor(now / day) - 13;
  const counts = Array<number>(14).fill(0);
  for (const item of list(commits)) {
    const info = record(item.commit);
    const time = Date.parse(string(record(info.author).date || record(info.committer).date));
    const offset = Math.floor(time / day) - first;
    if (offset >= 0 && offset < 14) counts[offset] = (counts[offset] ?? 0) + 1;
  }
  return counts;
}

export async function readRepo(call: GitHub, value: string, login: string, withAlerts: boolean) {
  const name = repoName(value), base = "/repos/" + name;
  const info = record(await call(base));
  const branch = string(info.default_branch, 150) || "main";
  const url = "https://github.com/" + name;
  const limited = async (endpoint: string) => call(base + endpoint).catch(() => null);
  const firstDay = new Date(Date.now() - 13 * 86_400_000).toISOString().slice(0, 10);
  const [builds, pulls, commits, releases, alerts] = await Promise.all([
    limited(`/actions/runs?per_page=1&branch=${encodeURIComponent(branch)}`),
    limited("/pulls?state=open&sort=updated&per_page=8"),
    limited(`/commits?per_page=100&since=${firstDay}T00:00:00Z`),
    limited("/releases/latest"),
    withAlerts ? limited("/dependabot/alerts?state=open&per_page=8") : null,
  ]);
  const latest = list(record(builds).workflow_runs)[0] ?? {};
  const build = check(latest);
  const build_url = /^https:\/\/github\.com\//.test(string(latest.html_url)) ? string(latest.html_url) : url + "/actions";
  const open = list(pulls).map((pull): Repo["pulls"][number] => {
    const number = count(pull.number);
    const reviews = list(pull.requested_reviewers);
    return { number, title: string(pull.title) || "Pull request", by: string(record(pull.user).login), at: string(pull.updated_at || pull.created_at),
      url: url + "/pull/" + number, checks: record(pull.head).sha === latest.head_sha ? build : "none",
      yours: !!login && reviews.some((person) => string(person.login).toLowerCase() === login.toLowerCase()) };
  });
  const repo: Repo = { name: string(info.full_name) || name, about: string(info.description), private: info.private === true, branch, url,
    pushed: string(info.pushed_at), build, build_url, days: commitDays(commits), pulls: open, issues: Math.max(0, count(info.open_issues_count) - open.length),
    stars: count(info.stargazers_count), release: string(record(releases).tag_name) };
  const needs: Need[] = [];
  if (build === "failed") needs.push({ id: name + ":build", kind: "failed", title: "Build failed", line: string(latest.name) || branch,
    repo: name, at: string(latest.updated_at), url: build_url });
  for (const pull of open.filter((item) => item.yours)) needs.push({ id: name + ":review:" + pull.number, kind: "review",
    title: pull.title, line: "Waiting for your review", repo: name, at: pull.at, url: pull.url });
  for (const alert of list(alerts)) {
    const id = count(alert.number);
    needs.push({ id: name + ":security:" + id, kind: "security", title: string(record(alert.security_advisory).summary) || "Dependency warning",
      line: "A dependency needs attention", repo: name, at: string(alert.created_at), url: url + "/security/dependabot/" + id });
  }
  return { repo, needs };
}

export async function findRepos(call: GitHub, q: string, watched: Repo[], signedIn: boolean) {
  const exact = /^(?:https:\/\/github\.com\/)?[\w.-]+\/[\w.-]+\/?$/.test(q);
  const rows = exact ? [record(await call("/repos/" + repoName(q)))] : [
    ...(signedIn ? list(await call("/user/repos?sort=updated&per_page=50")).filter((item) => string(item.full_name).toLowerCase().includes(q.toLowerCase())) : []),
    ...(q ? list(record(await call("/search/repositories?per_page=15&q=" + encodeURIComponent(q))).items) : []),
  ];
  const seen = new Set<string>();
  return rows.flatMap((row) => {
    const name = string(row.full_name);
    if (!name || seen.has(name.toLowerCase())) return [];
    seen.add(name.toLowerCase());
    return [{ name, about: string(row.description), private: row.private === true, watched: watched.some((repo) => repo.name.toLowerCase() === name.toLowerCase()) }];
  }).slice(0, 20);
}
