// An invented week, to show what it looks like.
import { addDays, at, dayOf } from "@thirdeye/tool-ui";
import type { Calendar, Event, EventInput } from "../types.ts";

const calendars: Calendar[] = [
  { id: "mine", name: "Mine", color: "#3b7bff", on: true, kind: "mine", problem: "", checked: "" },
  { id: "work", name: "Work", color: "#ef476f", on: true, kind: "google", problem: "", checked: new Date().toISOString() },
  { id: "home", name: "Family", color: "#f59e2b", on: true, kind: "apple", problem: "", checked: new Date().toISOString() },
];
const color = (id: string) => calendars.find((item) => item.id === id)!.color;
let n = 0;
const event = (away: number, from: number, length: number, calendar_id: string, title: string, more: Partial<Event> = {}): Event => {
  const day = addDays(dayOf(), away);
  return { id: String(++n), calendar_id, title, start: at(day, from * 60).toISOString(), end: at(day, (from + length) * 60).toISOString(), all_day: false, place: "", notes: "", color: color(calendar_id), people: [], join: "", todo_id: "", mine: calendar_id === "mine", ready: "", ...more };
};
const weekly = [-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6];
let events: Event[] = [
  ...weekly.filter((away) => ![0, 6].includes(new Date(`${addDays(dayOf(), away)}T12:00:00Z`).getUTCDay())).map((away) => event(away, 9.5, 0.5, "work", "Stand-up", { join: "https://meet.example.com" })),
  event(0, 11, 1, "work", "Launch page with Priya", { join: "https://meet.example.com", people: ["Priya Nair", "Lena Ortiz"], ready: "Pick a headline first. She prefers the second one." }),
  event(0, 14, 1.5, "mine", "Write the workshop outline"),
  event(0, 18.5, 1, "home", "Pick up Noa", { place: "School" }),
  event(0, 0, 0, "mine", "Pay the electricity", { all_day: true, todo_id: "x", color: "#7c5cff" }),
  event(1, 10, 1, "work", "Quarter numbers", { ready: "Tom's sheet is still missing October." }),
  event(1, 10.5, 1, "home", "Dentist", { place: "Dr. Albers" }),
  event(1, 15, 2, "mine", "Roof with dad", { ready: "Bring the ladder." }),
  event(2, 9, 3, "mine", "Deep work"),
  event(2, 13, 1, "work", "Lunch with Omar"),
  event(3, 13, 2.5, "home", "Sunday lunch", { place: "Mum's" }),
  event(4, 16, 1, "work", "Interview"),
  event(-1, 13, 1.5, "work", "Planning"),
  event(-2, 11, 1, "work", "Design review"),
  event(-2, 17, 1.5, "mine", "Gym"),
  event(-3, 14, 2, "mine", "Deep work"),
];
const change = (id: string, patch: Partial<Event>) => {
  events = events.map((item) => (item.id === id ? { ...item, ...patch } : item));
  return events.find((item) => item.id === id)!;
};

export const demo = {
  ways: () => [],
  calendars: () => calendars,
  events: ({ from, to }: { from: string; to: string }) => events.filter((item) => dayOf(item.start) <= to && dayOf(item.end) >= from),
  add: (input: EventInput) => {
    const next = { ...event(0, 9, 1, "mine", input.title), ...input, color: color("mine") } as Event;
    events = [...events, next];
    return next;
  },
  update: ({ id, ...patch }: { id: string } & Partial<EventInput>) => change(id, patch),
  remove: ({ id }: { id: string }) => {
    const gone = events.find((item) => item.id === id)!;
    events = events.filter((item) => item.id !== id);
    return gone;
  },
};
