// Notes as blocks, repeats, stats, covers and look settings.
import type { MemoryGraph, MemoryNode, MemoryNote, Todo } from "@thirdeye/contract";
import { describe, expect, it } from "vitest";
import { linkNotes } from "@/components/Markdown";
import { gistOf, guessArt, thumbOf } from "@/lib/cover";
import { buildTree, joinBlocks, layoutGraph, properties, resolveNote, splitBlocks, toggleCheckbox } from "@/lib/memory";
import { tempId } from "@/lib/id";
import { cleanPrefs, DEFAULT_PREFS } from "@/lib/prefs";
import { nextDay, repeatLabel } from "@/lib/repeat";
import { byUrgency, dayProgress, routines, weekDone, whenGroup } from "@/lib/stats";

const TZ = "Asia/Karachi";
const NOW = new Date("2026-12-04T10:00:00Z"); // Friday 15:00 in Karachi

let n = 0;
const todo = (extra: Partial<Todo> = {}): Todo => ({
  id: `t${++n}`, title: "Thing", gist: "", description: "", project: "", status: "open", stage: "todo", cover: "", thumb: null, origin: null, steps: [], repeat: null,
  series_id: null, priority: 0, due_at: null, remind_at: null, reminded_at: null, source: "me", created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z", done_at: null, ...extra,
});

describe("notes as blocks", () => {
  const samples = [
    "",
    "one line",
    "# Title\n\nText\nsame block\n\n\n\nafter gaps\n",
    "---\ntitle: X\n\ntags: [a]\n---\n# Title\nText right after\n",
    "Text\n\n```js\nconst a = 1;\n\n// blank line inside\n# not a heading\n```\n\nEnd",
    "~~~\n```\nstill code\n\n~~~\nout",
    "- a\n- b\n\n  continued\n\n| a | b |\n|---|---|\n| 1 | 2 |\n",
    "Windows\r\n\r\nlines\r\n# Head\r\ntext\r\n",
    "\n\nstarts with gaps\n   \nspaces between\n",
    "```\nnever closed\n\nrest",
  ];

  it("puts back exactly the same text", () => {
    for (const sample of samples) expect(joinBlocks(splitBlocks(sample))).toBe(sample);
  });

  it("keeps code, frontmatter and headings apart", () => {
    expect(splitBlocks(samples[4]!).map((b) => b.text)).toEqual(["Text", "```js\nconst a = 1;\n\n// blank line inside\n# not a heading\n```", "End"]);
    expect(splitBlocks(samples[3]!).map((b) => b.text)).toEqual(["---\ntitle: X\n\ntags: [a]\n---", "# Title", "Text right after"]);
  });

  it("changes only the edited block", () => {
    const blocks = splitBlocks(samples[4]!);
    blocks[0] = { ...blocks[0]!, text: "New" };
    expect(joinBlocks(blocks)).toBe(samples[4]!.replace("Text", "New"));
  });

  it("ticks the right box", () => {
    expect(toggleCheckbox("- [ ] a\n- [x] b\n  - [ ] c", 1)).toBe("- [ ] a\n- [ ] b\n  - [ ] c");
    expect(toggleCheckbox("- [ ] a\n- [x] b\n  - [ ] c", 2)).toBe("- [ ] a\n- [x] b\n  - [x] c");
    expect(toggleCheckbox("1. [ ] a", 0)).toBe("1. [x] a");
  });

  it("reads properties", () => {
    expect(properties('---\ntitle: "Hello"\nurl: https://a.b/c\n---')).toEqual([["title", "Hello"], ["url", "https://a.b/c"]]);
  });

  it("links notes but not code", () => {
    expect(linkNotes("See [[Sara]] and [[a/b|B (x)]]")).toBe("See [Sara](/memory?note=Sara) and [B (x)](/memory?note=a%2Fb)");
    expect(linkNotes("`[[x]]` and ```\n[[y]]\n```")).toBe("`[[x]]` and ```\n[[y]]\n```");
    expect(linkNotes("[[Q1 (old)#Part]]")).toBe("[Q1 (old)#Part](/memory?note=Q1%20%28old%29)");
  });
});

describe("memory tree and map", () => {
  const node = (path: string, kind: MemoryNode["kind"] = "note"): MemoryNode => ({ path, kind, name: path.split("/").at(-1)!, updated: "" });
  const nodes = [node("10-me", "folder"), node("10-me/Sara.md"), node("20-brain", "folder"), node("20-brain/Sara.md"), node("loose.md")];

  it("builds folders first", () => {
    const roots = buildTree(nodes);
    expect(roots.map((r) => r.path)).toEqual(["10-me", "20-brain", "loose.md"]);
    expect(roots[0]!.children.map((c) => c.path)).toEqual(["10-me/Sara.md"]);
  });

  it("finds a note by path, partial path or name", () => {
    expect(resolveNote("20-brain/Sara.md", nodes)).toBe("20-brain/Sara.md");
    expect(resolveNote("20-brain/sara", nodes)).toBe("20-brain/Sara.md");
    expect(resolveNote("sara", nodes)).toBe("10-me/Sara.md");
    expect(resolveNote("nobody", nodes)).toBeNull();
    expect(resolveNote("10-me", nodes)).toBeNull();
  });

  it("keeps every dot inside the frame", () => {
    const graph: MemoryGraph = {
      nodes: Array.from({ length: 30 }, (_, i) => ({ path: `f${i % 3}/n${i}.md`, title: `n${i}`, links: i % 4 })),
      edges: Array.from({ length: 20 }, (_, i) => [`f${i % 3}/n${i}.md`, `f${(i + 1) % 3}/n${i + 1}.md`] as [string, string]),
    };
    for (const p of layoutGraph(graph, 800, 500)) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(800);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(500);
    }
    expect(layoutGraph({ nodes: [{ path: "a.md", title: "a", links: 0 }], edges: [] }, 400, 300)).toMatchObject([{ x: 200 }]);
    expect(layoutGraph({ nodes: [], edges: [] }, 400, 300)).toEqual([]);
  });
});

describe("repeats", () => {
  it("finds the next day", () => {
    expect(nextDay("daily", "2026-12-31")).toBe("2027-01-01");
    expect(nextDay("weekdays", "2026-12-04")).toBe("2026-12-07");
    expect(nextDay("weekly:mon,thu", "2026-12-04")).toBe("2026-12-07");
    expect(nextDay("weekly:fri", "2026-12-04")).toBe("2026-12-11");
    expect(nextDay("monthly:31", "2027-01-31")).toBe("2027-02-28");
    expect(nextDay("nonsense", "2026-12-04")).toBeNull();
  });

  it("names them", () => {
    expect(repeatLabel("weekly:mon,thu")).toBe("Mon, Thu");
    expect(repeatLabel(null)).toBe("Does not repeat");
  });
});

describe("stats", () => {
  it("puts what matters first and hides later routines", () => {
    const list = [
      todo({ title: "later", due_at: "2026-12-20T10:00:00Z", priority: 1 }),
      todo({ title: "late", due_at: "2026-12-03T05:00:00Z" }),
      todo({ title: "doing", stage: "doing", priority: 2 }),
      todo({ title: "waiting", stage: "waiting", priority: 3, due_at: "2026-12-04T15:00:00Z" }),
      todo({ title: "tomorrow's walk", repeat: "daily", due_at: "2026-12-05T10:00:00Z" }),
      todo({ title: "done", status: "done" }),
    ];
    expect(byUrgency(list, NOW, TZ).map((t) => t.title)).toEqual(["doing", "late", "later", "waiting"]);
  });

  it("counts by local day, not UTC day", () => {
    // 20:00 UTC on the 3rd is already the 4th in Karachi.
    const list = [todo({ status: "done", done_at: "2026-12-03T20:00:00Z" }), todo({ status: "done", done_at: "2026-12-03T18:00:00Z" })];
    const week = weekDone(list, NOW, TZ);
    expect(week).toHaveLength(7);
    expect(week.at(-1)).toMatchObject({ key: "2026-12-04", done: 1, today: true });
    expect(week.at(-2)).toMatchObject({ key: "2026-12-03", done: 1 });
    expect(dayProgress(list, NOW, TZ)).toMatchObject({ done: 1, total: 1, percent: 100 });
    expect(dayProgress([], NOW, TZ).percent).toBe(0);
  });

  it("follows routines and streaks", () => {
    const row = (day: string) => todo({ repeat: "daily", series_id: "s", status: "done", done_at: `2026-12-${day}T08:00:00Z` });
    const open = todo({ repeat: "daily", series_id: "s", due_at: "2026-12-04T13:00:00Z" });
    expect(routines([open, row("03"), row("02"), row("30")], NOW, TZ)).toMatchObject([{ doneToday: false, streak: 2, todo: { id: open.id } }]);
    const next = { ...open, due_at: "2026-12-05T13:00:00Z" };
    expect(routines([next, row("04"), row("03")], NOW, TZ)).toMatchObject([{ doneToday: true, streak: 2 }]);
    expect(routines([row("02")], NOW, TZ)).toEqual([]);
  });

  it("groups by when", () => {
    const at = (due_at: string | null) => whenGroup(todo({ due_at }), NOW, TZ);
    expect([at("2026-12-03T10:00:00Z"), at("2026-12-04T18:59:00Z"), at("2026-12-04T19:30:00Z"), at("2026-12-10T10:00:00Z"), at("2026-12-30T10:00:00Z"), at(null)]).toEqual([
      "overdue", "today", "tomorrow", "week", "later", "none",
    ]);
  });
});

describe("covers", () => {
  it("picks the named, uploaded or guessed picture", () => {
    expect(thumbOf(todo({ cover: "art:food" }))).toEqual({ kind: "art", name: "food" });
    expect(thumbOf(todo({ cover: "/files/abc" }))).toMatchObject({ kind: "image", url: "/files/abc" });
    expect(thumbOf(todo({ title: "Pay the rent bill" }))).toEqual({ kind: "art", name: "bill" });
    expect(thumbOf(todo({ thumb: { kind: "big", text: "3 days", label: "left", tint: "#112233" } }))).toMatchObject({ text: "3 days" });
    // Unknown or hostile values never become an address.
    for (const cover of ["https://evil.example/x.png", "art:../../secret"]) expect(JSON.stringify(thumbOf(todo({ title: "Zzz", cover })))).not.toContain(cover.slice(4));
    expect(guessArt("zzz")).toBeNull();
  });

  it("makes a gist from the description when there is none", () => {
    expect(gistOf(todo({ gist: "Why" }))).toBe("Why");
    expect(gistOf(todo({ description: "https://a.b\n\n- **Account** is on [[x|the invoice]]" }))).toBe("Account is on the invoice");
    expect(gistOf(todo({ description: "Security work:\n- Rotate sessions" }))).toBe("Rotate sessions");
    expect(gistOf(todo())).toBe("");
  });
});

describe("look settings", () => {
  it("falls back on anything odd", () => {
    expect(cleanPrefs(null)).toEqual(DEFAULT_PREFS);
    expect(cleanPrefs({ theme: "pink", dark: "ribbon-light", light: "shoal", scale: 900 })).toEqual({ ...DEFAULT_PREFS, light: "shoal", scale: 150 });
  });
});

describe("temporary ids", () => {
  it("work without crypto.randomUUID and are marked as pending", () => {
    const original = crypto.randomUUID;
    Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true });
    try {
      const ids = new Set(Array.from({ length: 100 }, tempId));
      expect(ids.size).toBe(100);
      for (const id of ids) expect(id).toMatch(/^tmp-[0-9a-f]{24}$/);
    } finally {
      Object.defineProperty(crypto, "randomUUID", { value: original, configurable: true });
    }
  });
});
