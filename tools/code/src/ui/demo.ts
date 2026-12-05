// Invented repositories and sites, to show what it looks like.
import { addDays, dayOf } from "@thirdeye/tool-ui";
import type { Repo, Site, State } from "../types.ts";

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const wave = (base: number, seed: number) => Array.from({ length: 48 }, (_, i) => Math.round(base * (1 + 0.28 * Math.sin(i * 0.7 + seed) + 0.2 * Math.sin(i * 2.3 + seed))));
const site = (id: string, name: string, base: number, more: Partial<Site> = {}): Site => ({ id, name, url: `https://${name}`, up: true, since: ago(400), ms: base, times: wave(base, base), uptime: 100, certificate_until: addDays(dayOf(), 70), problem: "", ...more });
const repo = (name: string, build: Repo["build"], days: number[], pushed: number, more: Partial<Repo> = {}): Repo => ({ name, about: "", private: false, branch: "main", url: "https://github.com", pushed: ago(pushed), build, build_url: "", days, pulls: [], issues: 0, stars: 0, release: "", ...more });
const pull = (number: number, title: string, by: string, at: number, checks: "ok" | "failed" | "running", yours = false) => ({ number, title, by, at: ago(at), url: "https://github.com", checks, yours });

const times = wave(310, 2);
times.fill(0, 43);
const state: State = {
  github: { login: "sam-rivers", problem: "" }, at: ago(0.05),
  sites: [
    site("1", "northlight.example", 182),
    site("2", "shop.northlight.example", 310, { up: false, ms: 0, times, uptime: 99.21, since: ago(0.4), problem: "Answers with an error (502)" }),
    site("3", "docs.northlight.example", 96, { uptime: 99.98, certificate_until: addDays(dayOf(), 9) }),
    site("4", "api.northlight.example", 54),
  ],
  repos: [
    repo("northlight/site", "failed", [2, 0, 4, 6, 1, 0, 0, 3, 8, 5, 2, 7, 9, 4], 0.9, { issues: 4, pulls: [pull(214, "New launch page", "Lena", 3, "failed"), pull(209, "Faster pictures", "you", 30, "ok", true)] }),
    repo("northlight/app", "ok", [5, 7, 3, 0, 0, 6, 8, 11, 4, 2, 0, 0, 9, 6], 5, { issues: 11, pulls: [pull(88, "Dark mode", "Tom", 20, "running")] }),
    repo("northlight/tools", "ok", [0, 1, 0, 0, 0, 0, 2, 0, 0, 1, 0, 0, 0, 1], 50),
  ],
  needs: [
    { id: "a", kind: "down", title: "shop.northlight.example is down", line: "It has answered with an error (502) for 24 minutes.", url: "https://shop.northlight.example", at: ago(0.4), repo: "" },
    { id: "b", kind: "failed", title: "The site didn't build", line: "A variable is missing: PUBLIC_URL.", url: "https://github.com", at: ago(0.9), repo: "northlight/site" },
    { id: "c", kind: "review", title: "Dark mode", line: "Tom asked you to look at it yesterday.", url: "https://github.com", at: ago(20), repo: "northlight/app" },
  ],
};

export const demo = {
  ways: () => [],
  state: () => structuredClone(state),
  refresh: () => new Promise<void>((resolve) => setTimeout(resolve, 700)),
  "repos.find": ({ q }: { q: string }) => [{ name: `northlight/${q}`, about: "An example", private: false, watched: false }],
  "repos.add": () => structuredClone(state),
  "repos.remove": ({ name }: { name: string }) => ({ ...structuredClone(state), repos: state.repos.filter((item) => item.name !== name) }),
  "sites.add": () => structuredClone(state),
  "sites.remove": ({ id }: { id: string }) => ({ ...structuredClone(state), sites: state.sites.filter((item) => item.id !== id) }),
  "github.connect": () => structuredClone(state),
};
