import assert from "node:assert/strict";
import test from "node:test";
import { commitDays, readRepo, repoName } from "../src/github.ts";
import { sampleSite } from "../src/server.ts";
import type { Site } from "../src/types.ts";

test("limits repository addresses to one owner and one repository", () => {
  assert.equal(repoName("https://github.com/example/sample.git"), "example/sample");
  assert.throws(() => repoName("https://other.example/example/sample"));
  assert.throws(() => repoName("example/.."));
});

test("commits fall on the UTC day they were written", () => {
  const counts = commitDays([{ commit: { author: { date: "2025-04-02T23:00:00Z" } } },
    { commit: { author: { date: "2025-04-03T14:00:00Z" } } }], Date.parse("2025-04-03T17:00:00Z"));
  assert.equal(counts.length, 14);
  assert.deepEqual(counts.slice(-3), [0, 1, 1]);
});

test("records downtime and the time a site came back", () => {
  const initial: Site = { id: "1", name: "Example", url: "https://site.example", up: true, since: "2025-04-01T09:00:00Z", ms: 50, times: [50],
    uptime: 100, certificate_until: "", problem: "" };
  const down = sampleSite(initial, { status: 503, ms: 30, certificate_until: "", problem: "Unavailable" }, "2025-04-03T09:00:00Z");
  assert.equal(down.up, false);
  assert.equal(down.uptime, 50);
  const up = sampleSite(down, { status: 200, ms: 95, certificate_until: "2025-05-05T00:00:00Z", problem: "" }, "2025-04-03T09:05:00Z");
  assert.equal(up.up, true);
  assert.equal(up.uptime, 66.7);
  assert.equal(up.since, "2025-04-03T09:05:00Z");
  assert.equal(up.certificate_until, "2025-05-05T00:00:00Z");
});

test("build and review findings reflect GitHub's reply", async () => {
  const { repo, needs } = await readRepo(async (query) => {
    if (query === "/repos/example/sample") return { default_branch: "main" };
    if (query.includes("/actions/")) return { workflow_runs: [{ status: "completed", conclusion: "failure", head_sha: "demo" }] };
    if (query.includes("/pulls?")) return [{ number: 4, title: "Fix dates", requested_reviewers: [{ login: "sample" }], head: { sha: "demo" } }];
    return [];
  }, "example/sample", "sample", false);
  assert.equal(repo.build, "failed");
  assert.equal(repo.pulls[0]?.checks, "failed");
  assert.deepEqual(needs.map(({ kind }) => kind), ["failed", "review"]);
});
