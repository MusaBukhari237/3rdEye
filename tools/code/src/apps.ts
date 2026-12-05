import { appObject, useWay, type ConnectedWay, type ToolContext } from "@thirdeye/tool-sdk";
import type { GitHub } from "./github.ts";

export const githubProviders = [{ id: "github", name: "GitHub", logo: "github" }];

const repoActions: Record<string, [string, string]> = {
  "": ["GITHUB_GET_A_REPOSITORY", "get_repository"],
  "pulls": ["GITHUB_LIST_PULL_REQUESTS", "list_pull_requests"],
  "commits": ["GITHUB_LIST_COMMITS", "list_commits"],
  "actions/runs": ["GITHUB_LIST_WORKFLOW_RUNS_FOR_A_REPOSITORY", "actions_list"],
  "releases/latest": ["GITHUB_GET_THE_LATEST_RELEASE", "get_latest_release"],
  "dependabot/alerts": ["GITHUB_LIST_DEPENDABOT_ALERTS_FOR_A_REPOSITORY", "list_dependabot_alerts"],
};

function wrapArray(data: unknown) {
  const row = appObject(data);
  return Array.isArray(data) ? data : row.items ?? row.repositories ?? row.pulls ?? row.commits ?? row.value ?? data;
}

export function linkedGitHub(ctx: ToolContext, way: ConnectedWay): GitHub {
  return async (endpoint) => {
    const { pathname, searchParams } = new URL(endpoint, "https://api.github.com");
    if (pathname === "/user") {
      return useWay(ctx, way, "GITHUB_GET_THE_AUTHENTICATED_USER", {}, "get_me");
    }
    if (pathname === "/search/repositories") {
      const q = searchParams.get("q");
      const per_page = Number(searchParams.get("per_page") || 15);
      return useWay(ctx, way, "GITHUB_SEARCH_REPOSITORIES", way.toolkit ? { q, per_page } : { query: q, perPage: per_page }, "search_repositories");
    }
    if (pathname === "/user/repos") {
      if (!way.toolkit) return [];
      return wrapArray(await useWay(ctx, way, "GITHUB_LIST_REPOSITORIES_FOR_THE_AUTHENTICATED_USER", { sort: "updated", per_page: 50 }));
    }
    const [, kind, owner, repo, ...parts] = pathname.split("/");
    const detail = parts.join("/");
    const selected = repoActions[detail];
    if (kind !== "repos" || !owner || !repo || !selected) throw new Error("That GitHub action is unavailable.");
    const [slug, direct] = selected;
    const fields: Record<string, unknown> = { owner, repo };
    const options = detail === "pulls" ? ["state", "sort", "per_page"] :
      detail === "commits" ? ["since", "per_page"] : detail === "actions/runs" ? ["branch", "per_page"] :
        detail === "dependabot/alerts" ? ["state", "per_page"] : [];
    for (const key of options) {
      const value = searchParams.get(key);
      if (value) fields[!way.toolkit && key === "per_page" ? "perPage" : key] = key === "per_page" ? Number(value) : value;
    }
    if (!way.toolkit && detail === "actions/runs") fields.method = "list_workflow_runs";
    if (!way.toolkit && !detail) {
      try { return await useWay(ctx, way, slug, fields, direct); }
      catch {
        const found = await useWay(ctx, way, "GITHUB_SEARCH_REPOSITORIES", { query: `repo:${owner}/${repo}`, perPage: 3 }, "search_repositories");
        const items = appObject(found).items;
        const exact = Array.isArray(items) && items.find((item) =>
          typeof item?.full_name === "string" && item.full_name.toLowerCase() === `${owner}/${repo}`.toLowerCase());
        if (!exact) throw new Error("GitHub could not find that repository.");
        return exact;
      }
    }
    const result = await useWay(ctx, way, slug, fields, direct);
    return ["pulls", "commits", "dependabot/alerts"].includes(detail) ? wrapArray(result) : result;
  };
}
