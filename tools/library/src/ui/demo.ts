// An invented shelf, to show what it looks like.
import type { Item } from "../types.ts";

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
let n = 0;
const item = (site: string, title: string, author: string, topic: string, hours: number, summary: string, ideas: string[], use: string, quotes: string[] = [], evidence = "The author's own experience."): Item => ({
  id: String(++n), url: `https://${site}/example`, state: "saved", added: ago(hours), note: `30-library/sources/${n}.md`,
  source: { title, site, author, coverage: "full", limitation: "" }, card: { summary, topic, ideas, evidence, use, quotes },
});
let items: Item[] = [
  { id: "q", url: "https://medium.com/@someone/how-we-price-things", state: "reading", added: ago(0.02) },
  item("youtube.com", "Why small kitchens cook better food", "Nadia Costa", "Cooking", 5, "Small kitchens force you to plan, and planning is what makes the food good.", ["Lay everything out before the heat goes on", "One pan, three uses", "Clean while the water boils"], "Try the one-pan week with the recipes you already know.", ["A big kitchen hides a bad plan."]),
  item("substack.com", "Pricing is a promise", "Omar Haddad", "Business", 22, "People don't compare prices, they compare promises. Say what stays true after they paid.", ["Three prices are easier than two", "Name the plan after who it is for", "Raise the price when nobody complains"], "Your workshop has one price. Give it three.", ["If nobody says it is too expensive, it is too cheap."], "Four examples from shops the author ran."),
  item("github.com", "A tiny design system in 200 lines", "lena-o", "Design", 30, "You need nine colours, three sizes and one shadow. The rest is taste.", ["Name colours by job, not by look", "One radius for everything"], "Check the app's colours against the nine jobs."),
  item("arxiv.org", "Sleep and what we remember", "Tom Becker and others", "Health", 70, "Going over something shortly before sleep doubles how much of it is left after a week.", ["Ten minutes is enough", "Writing by hand helps more than typing"], "Look at tomorrow's talk for ten minutes tonight.", [], "A study with 212 people. Small, but done twice."),
  item("reddit.com", "What I learned from 100 landlords", "u/quietkeys", "Home", 90, "Ask for the last three electricity bills. Nobody does, and they tell you everything.", ["Visit at the loudest hour", "Open every tap"], ""),
  item("nytimes.com", "The quiet return of the paper map", "Mia Lind", "Travel", 120, "People who walk with a paper map remember twice as many places.", ["Mark three places and improvise the rest"], "Print one for Lisbon.", ["We didn't get lost. We got somewhere else."]),
  { id: "f", url: "https://x.com/someone/status/1", state: "failed", added: ago(40), error: "This one needs you to be signed in to X." },
];
const find = (id: string) => items.find((entry) => entry.id === id) ?? null;

export const demo = {
  list: () => ({ page: 0, more: false, rows: items }),
  read: ({ id }: { id: string }) => find(id),
  add: ({ links }: { links: string }) => {
    const next = links.split(/\s+/).filter(Boolean).map((url): Item => ({ id: String(++n), url, state: "queued", added: ago(0) }));
    items = [...next, ...items];
    return next;
  },
  retry: ({ id }: { id: string }) => {
    items = items.map((entry) => (entry.id === id ? { ...entry, state: "queued" as const } : entry));
    return { ok: true as const };
  },
  remove: ({ id }: { id: string }) => {
    const gone = find(id)!;
    items = items.filter((entry) => entry.id !== id);
    return gone;
  },
  restore: ({ item }: { item: Item }) => void (items = [...items, item].sort((a, b) => b.added.localeCompare(a.added))),
  recall: () => [items.find((entry) => entry.card?.topic === "Health")!, items.find((entry) => entry.card?.topic === "Business")!],
  recalled: () => {},
  ask: ({ question }: { question: string }) => ({ answer: `Two things on your shelf are about “${question}”.\n\n- **Omar Haddad** says three prices are easier to choose from than two.\n- **Nadia Costa** would plan first and buy later.`, sources: items.filter((entry) => entry.card).slice(0, 2).map((entry) => ({ title: entry.source!.title, url: entry.url })) }),
  sessions: () => [],
};
