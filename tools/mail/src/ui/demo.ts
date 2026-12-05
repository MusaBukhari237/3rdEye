// Invented mail, for looking around before anything is connected.
import { addDays, dayOf } from "@thirdeye/tool-ui";
import type { Account, Brief, FullMail, Group, Mail } from "../types.ts";

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const inDays = (n: number) => addDays(dayOf(), n);

const accounts: Account[] = [
  { id: "work", name: "Work", address: "sam@northlight.example", provider: "other", through: "", color: "#3b82f6", on: true, unread: 14, state: "ok", problem: "", checked: minutesAgo(6) },
  { id: "home", name: "Home", address: "sam.rivers@example.com", provider: "gmail", through: "Composio", color: "#f97316", on: true, unread: 31, state: "ok", problem: "", checked: minutesAgo(6) },
];

let n = 0;
function mail(account_id: string, name: string, domain: string, subject: string, line: string, ago: number, more: Partial<Mail> = {}): Mail {
  const address = `${name.split(" ")[0]!.toLowerCase()}@${domain || "example.com"}`;
  return { id: `m${++n}`, account_id, from: { name, address, domain }, subject, preview: line, at: minutesAgo(ago), unread: true, files: 0, line, needs: "", day: "", code: "", todo_id: "", ...more };
}

const people: Mail[] = [
  mail("work", "Priya Nair", "", "Re: Launch page copy", "Wants your yes on the new headline before noon.", 38, { needs: "reply", day: inDays(0) }),
  mail("work", "Tom Becker", "", "Invoice 2041", "Asks if the September invoice went out, second time.", 190, { needs: "reply" }),
  mail("home", "Mum", "", "Sunday", "Lunch on Sunday at one. She asks if you bring dessert.", 300, { needs: "reply", day: inDays(3) }),
];
const work: Mail[] = [
  mail("work", "GitHub", "github.com", "[northlight/site] Run failed: deploy", "The deploy of the site failed on the build step.", 55, { needs: "do" }),
  mail("work", "Figma", "figma.com", "Lena commented on Checkout v3", "Lena left 4 comments on the checkout design.", 130),
  mail("work", "Linear", "linear.app", "3 issues assigned to you", "Three issues, none due this week.", 420),
];
const bills: Mail[] = [
  mail("home", "City Power", "citypower.example", "Your bill is ready", "Electricity, 84.20, by Friday.", 600, { needs: "pay", day: inDays(2), files: 1 }),
  mail("home", "Netflix", "netflix.com", "Your price is changing", "Goes from 13.99 to 15.99 next month.", 900, { needs: "know", day: inDays(20) }),
  mail("work", "Stripe", "stripe.com", "Payout on its way", "A payout of 2,310.00 arrives tomorrow.", 260, { day: inDays(1) }),
];
const orders: Mail[] = [
  mail("home", "DHL", "dhl.com", "Arriving today", "Your parcel comes between 2 and 4.", 90, { day: inDays(0) }),
  mail("home", "IKEA", "ikea.com", "Order confirmed", "The desk lamp ships on Thursday.", 1300, { unread: false }),
];
const safety: Mail[] = [mail("home", "Google", "google.com", "New sign-in on Windows", "Someone signed in from a new computer. It matches your laptop.", 720, { needs: "know" })];
const news: Mail[] = ["Substack", "Medium", "Notion", "Spotify", "Dropbox"].map((name, i) => mail("home", name, `${name.toLowerCase()}.com`, `${name} news`, "Nothing you follow closely.", 800 + i * 70));

const groups: Group[] = [
  { id: "people", kind: "people", title: "People", line: "Priya and Tom wait for an answer. Your mum plans Sunday lunch.", detail: "- **Priya** has two headlines and needs your pick **before noon**. She prefers the second.\n- **Tom** asks for the second time if invoice 2041 went out. It is not in your sent mail.\n- **Mum** invites you for Sunday at one, and hopes you bring dessert.", mails: people },
  { id: "work", kind: "work", title: "Work", line: "The site's deploy failed. The rest can wait.", detail: "- The deploy of **northlight/site** stopped on the build step: a missing variable.\n- **Lena** has 4 comments on the checkout, two are questions for you.\n- Linear has three new issues, none due this week.", mails: work },
  { id: "money", kind: "money", title: "Money", line: "One bill by Friday. Netflix gets dearer. A payout is coming.", detail: "- **City Power**: 84.20 by Friday.\n- **Netflix** goes from 13.99 to 15.99 a month.\n- **Stripe** pays out 2,310.00 tomorrow.", mails: bills },
  { id: "orders", kind: "orders", title: "Orders", line: "A parcel comes today between 2 and 4.", detail: "- **DHL** comes today between 2 and 4. Someone has to sign.\n- The **lamp** ships on Thursday.", mails: orders },
  { id: "security", kind: "security", title: "Safety", line: "A new sign-in that looks like you.", detail: "Google saw a sign-in from a new Windows computer in your city. That is most likely your own laptop.", mails: safety },
  { id: "news", kind: "news", title: "Can wait", line: "Five newsletters and nothing in them for you.", detail: "Substack, Medium, Notion, Spotify and Dropbox. None is about something you follow.", mails: news },
];
const all = groups.flatMap((group) => group.mails);
const brief = (): Brief => ({
  id: "demo",
  at: minutesAgo(6),
  since: minutesAgo(1440),
  headline: "Three people are waiting. The rest is quiet.",
  text: "Priya needs an answer before noon. The site's deploy failed, and one bill is due on Friday.",
  needs: [people[0]!, work[0]!, people[1]!, bills[0]!, people[2]!],
  groups,
  counts: { new: 45, unread: all.filter((item) => item.unread).length, people: 3, noise: 23 },
});
const mark = (unread: boolean) => ({ ids }: { ids: string[] }) => {
  const changed = all.filter((item) => ids.includes(item.id) && item.unread !== unread);
  for (const item of changed) item.unread = unread;
  return changed.map((item) => item.id);
};

export const demo = {
  ways: () => [],
  accounts: () => accounts,
  brief,
  refresh: () => new Promise<void>((resolve) => setTimeout(resolve, 1200)),
  read: mark(false),
  unread: mark(true),
  search: ({ q }: { q: string }) => all.filter((item) => `${item.from.name} ${item.subject} ${item.line}`.toLowerCase().includes(q.toLowerCase())),
  history: () => [],
  mail: ({ id }: { id: string }): FullMail => {
    const found = all.find((item) => item.id === id)!;
    const text = `Hi Sam,\n\n${found.line}\n\nThank you,\n${found.from.name}`;
    return { ...found, to: [{ name: "Sam Rivers", address: "sam@northlight.example", domain: "" }], text, html: "", attachments: found.files ? [{ name: "bill.pdf", size: 84_000, type: "application/pdf" }] : [], remote_pictures: false };
  },
};
