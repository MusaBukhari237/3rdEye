import { createHash } from "node:crypto";
import { expandRecurringEvent, sync, type CalendarResponse, type ParameterValue } from "node-ical";
import type { Calendar, Event } from "./types.ts";

const DAY = 86_400_000;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
export const isDay = (value: unknown): value is string =>
  typeof value === "string" && datePattern.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
export const addDay = (day: string, days: number) => new Date(Date.parse(day) + days * DAY).toISOString().slice(0, 10);
export const dayOf = (date: Date | number, zone: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);

/** Turn the owner's wall time into an instant. Working hours follow clock changes. */
export function localTime(day: string, clock: string, zone: string) {
  const format = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const wanted = Date.parse(`${day}T${clock}:00Z`);
  let instant = wanted;
  for (let tries = 0; tries < 3; tries++) {
    const parts = Object.fromEntries(format.formatToParts(instant).map(({ type, value }) => [type, value]));
    const seen = Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:00Z`);
    if (seen === wanted) break;
    instant += wanted - seen;
  }
  return new Date(instant);
}

export function parseFeed(text: string, zone: string) {
  if (!/^\s*BEGIN:VCALENDAR\b/i.test(text)) throw new Error("This address did not return a calendar.");
  // Unlabelled times in a feed are local to the person viewing it.
  const unfolded = text.replace(/\r?\n[ \t]/g, "").replaceAll("\r\n", "\n");
  const localized = unfolded.replace(/^BEGIN:VEVENT\n[\s\S]*?^END:VEVENT\b/gim, (event) =>
    event.replace(/^(DTSTART|DTEND|RECURRENCE-ID|EXDATE|RDATE):((?:\d{8}T\d{6})(?:,\d{8}T\d{6})*)$/gim, `$1;TZID=${zone}:$2`));
  return sync.parseICS(localized);
}

const clean = (value: ParameterValue | undefined, cap: number) => (typeof value === "string" ? value : value?.val ?? "").trim().slice(0, cap);
export function joinLink(...items: string[]) {
  for (const item of items) {
    for (const candidate of item.matchAll(/https:\/\/[^\s<>"']+/gi)) {
      const url = URL.parse(candidate[0].replace(/[).,;]+$/, ""));
      if (!url || url.username || url.password) continue;
      if (/^(?:meet\.google\.com|meet\.jit\.si|teams\.microsoft\.com|(?:[\w-]+\.)*(?:zoom\.us|webex\.com|whereby\.com))$/i.test(url.hostname)) {
        return url.href.slice(0, 512);
      }
    }
  }
  return "";
}

export function expandFeed(data: CalendarResponse, calendar: Calendar, from: Date, to: Date, zone: string): Event[] {
  const output: Event[] = [];
  const parserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  for (const event of Object.values(data)) {
    if (!event || event.type !== "VEVENT" || event.status === "CANCELLED" || !event.start) continue;
    if (/FREQ=(?:SECONDLY|MINUTELY)(?:;|$)/i.test(String(event.rrule ?? ""))) continue;
    let occurrences;
    try {
      occurrences = expandRecurringEvent(event, {
        from: new Date(from.getTime() - DAY), to: new Date(to.getTime() + DAY), expandOngoing: true,
      });
    } catch { continue; }
    for (const occurrence of occurrences) {
      if (occurrence.event.status === "CANCELLED") continue;
      const all_day = occurrence.isFullDay;
      const time = (date: Date) => all_day ? localTime(dayOf(date, parserZone), "00:00", zone) : date;
      const startDate = time(occurrence.start);
      const endDate = time(occurrence.end);
      if (startDate >= to || endDate < from || (endDate <= from && endDate > startDate)) continue;
      const start = startDate.toISOString();
      const id = createHash("sha256").update(JSON.stringify([calendar.id, event.uid, start])).digest("hex").slice(0, 24);
      const detail = occurrence.event;
      const place = clean(detail.location, 200), notes = clean(detail.description, 550);
      const invitees = Array.isArray(detail.attendee) ? detail.attendee : detail.attendee ? [detail.attendee] : [];
      const people = invitees.slice(0, 12).map((person) =>
        (typeof person === "string" ? person.replace(/^mailto:/i, "") : person.params?.CN || person.val.replace(/^mailto:/i, "")).slice(0, 100));
      output.push({ id, calendar_id: calendar.id, title: clean(occurrence.summary, 200) || "Calendar event",
        start, end: endDate.toISOString(), all_day, place, notes, color: calendar.color, people,
        join: joinLink(detail.url ?? "", place, notes), todo_id: "", mine: false, ready: "" });
      if (output.length >= 350) return output;
    }
  }
  return output;
}
