// Invented chats, for looking around before a phone is linked.
import { addDays, dayOf } from "@thirdeye/tool-ui";
import type { Account, Brief, Chat, Message, Talk } from "../types.ts";

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const accounts: Account[] = [
  { id: "me", name: "Mine", phone: "+1 555 0100", color: "#22c55e", on: true, unread: 37, state: "ok", problem: "", seen: ago(2) },
  { id: "shop", name: "Shop", phone: "+1 555 0101", color: "#a855f7", on: true, unread: 12, state: "ok", problem: "", seen: ago(4) },
];
const chat = (id: string, account_id: string, name: string, last: string, minutes: number, unread: number, more: Partial<Chat> = {}): Chat => ({ id, account_id, name, group: false, picture: "", last, last_at: ago(minutes), unread, muted: false, hidden: false, mentioned: false, ...more });
const chats = {
  lena: chat("lena", "me", "Lena Ortiz", "Can you send me the address again?", 12, 3),
  dad: chat("dad", "me", "Dad", "Voice message", 48, 2),
  omar: chat("omar", "shop", "Omar Haddad", "Is the blue one still there?", 65, 4),
  trip: chat("trip", "me", "Lisbon trip", "Mia: I booked mine!", 25, 21, { group: true, mentioned: true }),
  block: chat("block", "me", "Our building", "Water is off on Tuesday, 9 to 12", 140, 9, { group: true }),
  nadia: chat("nadia", "shop", "Nadia Costa", "Got the parcel, thank you!!", 200, 1),
  gym: chat("gym", "me", "Gym buddies", "Jon: 😂😂", 300, 8, { group: true, muted: true }),
};
const quote = (from: string, text: string, minutes: number, more = {}) => ({ from, text, at: ago(minutes), mine: false, voice: false, ...more });
const inDays = (n: number) => addDays(dayOf(), n);

const lena: Talk = {
  chat: chats.lena, needs: "reply", day: inDays(0), todo_id: "", known: "", line: "Lena is on her way and needs the address.",
  detail: "Lena left work at five and is on her way to you. She lost the address and asks for it. She also brings the **charger** you forgot at hers.",
  quotes: [quote("Lena", "On my way! Leaving work now", 18), quote("Lena", "Can you send me the address again?", 12)],
};
const omar: Talk = {
  chat: chats.omar, needs: "decide", day: "", todo_id: "", known: "Your note on the shop says two blue ones are left.", line: "Omar wants the blue lamp and asks for a better price.",
  detail: "Omar asks if the **blue lamp** is still there and offers **40** for it. He can pick it up today.",
  quotes: [quote("Omar", "Is the blue one still there?", 70), quote("Omar", "I can do 40 and pick it up today", 65)],
};
const dad: Talk = {
  chat: chats.dad, needs: "do", day: inDays(1), todo_id: "x", known: "You already have a to-do for this.", line: "Your dad asks you to bring the ladder tomorrow.",
  detail: "A voice message of 48 seconds. He fixes the roof tomorrow and needs **your ladder**. He also says your aunt sends her love.",
  quotes: [quote("Dad", "Could you bring the ladder tomorrow? I want to have a look at the roof before the rain comes.", 48, { voice: true })],
};
const trip: Talk = {
  chat: chats.trip, needs: "pay", day: inDays(4), todo_id: "", known: "", line: "Everyone booked. You still have to pay Mia 180 for the flat.",
  detail: "- Mia and Jon booked their flights, both land on **Friday at 11**\n- The flat is **180 each**, to Mia, before Wednesday\n- They want to know if you eat fish",
  quotes: [quote("Mia", "I booked mine!", 25), quote("Jon", "@you don't forget the flat money 👀", 22)],
};
const block: Talk = { chat: chats.block, needs: "know", day: inDays(3), todo_id: "", known: "", line: "No water on Tuesday from nine to twelve.", detail: "The water is off on **Tuesday from 9 to 12**. The rest is about who blocks the bike stand.", quotes: [quote("Mr. Weber", "Water is off on Tuesday, 9 to 12", 140)] };
const nadia: Talk = { chat: chats.nadia, needs: "", day: "", todo_id: "", known: "", line: "Nadia got her parcel and is happy.", detail: "The parcel arrived and nothing is missing.", quotes: [quote("Nadia", "Got the parcel, thank you!!", 200)] };
const gym: Talk = { chat: chats.gym, needs: "", day: "", todo_id: "", known: "", line: "Jokes.", detail: "Eight messages, all jokes.", quotes: [] };

const brief = (): Brief => ({
  id: "demo", at: ago(4), since: ago(700), headline: "Lena needs the address. Now.", text: "She is on her way. Omar wants to buy the lamp today, and your dad needs the ladder tomorrow.",
  needs: [lena, omar, dad, trip], talks: [nadia], groups: [block, gym], counts: { chats: 7, messages: 48, voice: 2, people_waiting: 4 },
});
const message = (id: number, from: string, text: string, minutes: number, more: Partial<Message> = {}): Message => ({ id: String(id), at: ago(minutes), mine: from === "", from, kind: "text", text, heard: "", seconds: 0, file: "", quote: null, reactions: [], deleted: false, ...more });

export const demo = {
  accounts: () => accounts,
  brief,
  refresh: () => new Promise<void>((resolve) => setTimeout(resolve, 1200)),
  hide: ({ chat_id, hidden }: { chat_id: string; hidden: boolean }) => {
    const found = Object.values(chats).find((item) => item.id === chat_id)!;
    found.hidden = hidden;
    return { ...found };
  },
  chats: ({ q = "", unread, hidden = false }: { q?: string; unread?: boolean; hidden?: boolean }) => Object.values(chats).filter((item) => item.hidden === hidden && item.name.toLowerCase().includes(q.toLowerCase()) && (!unread || item.unread)).sort((a, b) => b.last_at.localeCompare(a.last_at)),
  messages: ({ chat_id }: { chat_id: string }) => {
    const found = Object.values(chats).find((item) => item.id === chat_id)!;
    const talk = [lena, omar, dad, trip, block, nadia, gym].find((item) => item.chat.id === chat_id);
    const list = [
      message(1, found.name.split(" ")[0]!, "Hey, how are you?", 1500),
      message(2, "", "All good! You?", 1490, { reactions: ["👍"] }),
      ...(talk?.quotes ?? []).map((item, i) => message(i + 3, item.from, item.voice ? "" : item.text, (Date.now() - Date.parse(item.at)) / 60_000, item.voice ? { kind: "voice", seconds: 48, heard: item.text } : {})),
    ];
    return { chat: found, messages: list, more: false };
  },
};
