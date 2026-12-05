import type { Way, WaySignIn } from "@thirdeye/tool-sdk";

/** Code watch: GitHub repositories and whether sites answer. Only looks. */
export interface Methods {
  state(): State;
  "repos.find"(input: { q: string }): { name: string; about: string; private: boolean; watched: boolean }[];
  "repos.add"(input: { name: string }): State;
  "repos.remove"(input: { name: string }): State;
  /** Checks the token (read-only is enough), saves it as a secret. "" forgets it. */
  "github.connect"(input: { token: string }): State;
  /** GitHub in apps the owner connected. */
  ways(): Way[];
  "github.useWay"(input: { way: string }): State | WaySignIn;
  "sites.add"(input: { url: string; name?: string }): State;
  "sites.remove"(input: { id: string }): State;
  refresh(): void;
}
/** ctx.emit: "state" (State) */
export interface State { github: { login: string; problem: string } | null; repos: Repo[]; sites: Site[]; needs: Need[]; at: string }
export interface Need { id: string; kind: "failed" | "review" | "mention" | "down" | "security" | "issue"; title: string; line: string; url: string; at: string; repo: string }
export interface Repo {
  name: string; about: string; private: boolean; branch: string; url: string; pushed: string;
  build: "ok" | "failed" | "running" | "none"; build_url: string;
  /** Changes per day, oldest first, 14 numbers. */
  days: number[];
  pulls: { number: number; title: string; by: string; at: string; url: string; checks: "ok" | "failed" | "running" | "none"; yours: boolean }[];
  issues: number; stars: number; release: string;
}
export interface Site { id: string; name: string; url: string; up: boolean; since: string; ms: number; /** Answer times, oldest first, up to 48. 0 = didn't answer. */ times: number[]; uptime: number; certificate_until: string; problem: string }
