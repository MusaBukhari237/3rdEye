// Invented chats, to show what it looks like.
import type { App, End, Ends } from "../types.ts";

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const end = (id: string, app: End["app"], title: string, project: string, hours: number, why: End["why"], weight: End["weight"], line: string, detail: string, question = ""): End => ({ id, app, title, project, at: ago(hours), why, weight, line, detail, question, state: "open", until: "", link: "" });
const ends: End[] = [
  end("1", "claude-code", "Move the shop to the new checkout", "shop", 5, "asks", 3, "The new checkout works. It wants to know if the old one can go.", "The new checkout is built and all 48 tests pass. Before it removes the old pages it needs your yes, because two old links still point at them.", "Shall I delete the old checkout, or keep it behind a switch for a week?"),
  end("2", "codex", "Find out why the export is slow", "reports", 20, "unread", 2, "It found the reason and fixed it. Nobody has looked.", "The export asked the database once per row. It is now one question, and **14 times** faster. The change is on its own branch and waits for you."),
  end("3", "cursor", "Dark mode for the settings page", "app", 28, "stopped", 2, "Stopped halfway when the limit was reached. Three of five screens are done.", "Profile, Billing and Team are done. **Notifications** and **Security** are left."),
  end("4", "thirdeye", "Plan the Lisbon trip", "", 50, "plan", 1, "The plan is ready, but the flat and the museum aren't booked.", "You settled on four days and a budget. It suggested booking the flat this week and the tile museum for Saturday morning."),
  end("5", "t3-code", "Landing page for the workshop", "workshop", 70, "asks", 2, "Two versions are ready. It wants you to pick one.", "Version A leads with the date, version B with a quote from last year.", "A or B?"),
  end("6", "opencode", "Clean up old images", "site", 110, "unread", 1, "Freed 2.1 GB and left a list of what it wasn't sure about.", "It removed 412 pictures that nothing uses. **18** are on a list because a newsletter might still show them."),
];
const apps: App[] = [
  { id: "claude-code", name: "Claude Code", logo: "claude", found: true, on: true, chats: 214, where: "" },
  { id: "codex", name: "Codex", logo: "openai", found: true, on: true, chats: 97, where: "" },
  { id: "cursor", name: "Cursor", logo: "cursor", found: true, on: false, chats: 33, where: "" },
  { id: "gemini", name: "Gemini", logo: "googlegemini", found: false, on: false, chats: 0, where: "" },
];

export const demo = {
  ends: (): Ends => ({ at: ago(0.1), headline: "Two chats wait for a yes from you.", ends, counts: { asks: 2, unread: 2, stopped: 1, plan: 1 }, checked: 344 }),
  refresh: () => new Promise<void>((resolve) => setTimeout(resolve, 900)),
  apps: () => apps,
  "apps.set": ({ id, on }: { id: string; on: boolean }) => {
    const app = apps.find((item) => item.id === id);
    if (app) app.on = on;
    return [...apps];
  },
  chat: ({ id }: { id: string }) => {
    const found = ends.find((item) => item.id === id)!;
    return { end: found, messages: [{ role: "you" as const, text: found.title, at: ago(60) }, { role: "ai" as const, text: `${found.detail}\n\n${found.question}`, at: found.at }] };
  },
  set: ({ id, state }: { id: string; state: End["state"] }) => Object.assign(ends.find((item) => item.id === id)!, { state }),
  handover: ({ id }: { id: string }) => ({ text: `Go on with this: ${ends.find((item) => item.id === id)!.title}\n\n${ends.find((item) => item.id === id)!.detail}` }),
};
