import type { Way, WaySignIn } from "@thirdeye/tool-sdk";

export interface Methods {
  calendars(): Calendar[];
  /** A calendar's private address (iCal). Checks it first. "google", "apple" and "outlook" addresses are recognised. */
  "calendars.add"(input: { url: string; name?: string }): Calendar;
  /** Calendars in apps the owner connected (Google Calendar, Outlook… through Composio), not used here yet. */
  ways(): Way[];
  "calendars.addWay"(input: { way: string }): Calendar[] | WaySignIn;
  "calendars.update"(input: { id: string; name?: string; color?: string; on?: boolean }): Calendar;
  "calendars.remove"(input: { id: string }): void;
  /** Days are YYYY-MM-DD in the owner's timezone. Repeating events are written out. To-dos with a day are included. */
  events(input: { from: string; to: string }): Event[];
  /** Events the owner or an agent made here. */
  add(input: EventInput): Event;
  update(input: { id: string } & Partial<EventInput>): Event;
  remove(input: { id: string }): Event;
  /** Free time inside working hours, longest first. */
  free(input: { from: string; to: string; minutes: number }): { start: string; end: string }[];
  refresh(): void;
}
/** ctx.emit: "events" when anything changed */
export interface Calendar { id: string; name: string; color: string; on: boolean; kind: "mine" | "google" | "apple" | "outlook" | "other"; problem: string; checked: string }
export interface EventInput { title: string; start: string; end: string; all_day?: boolean; place?: string; notes?: string; color?: string }
export interface Event {
  id: string; calendar_id: string; title: string; start: string; end: string; all_day: boolean; place: string; notes: string; color: string; people: string[];
  /** Video call address found in the event. */
  join: string;
  todo_id: string;
  /** Only events made here can be changed. */
  mine: boolean;
  /** Something to know before it, from the last heartbeat. */
  ready: string;
}
