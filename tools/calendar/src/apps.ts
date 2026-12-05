import { createHash } from "node:crypto";
import { appObject, useWay, type ConnectedWay, type ToolContext } from "@thirdeye/tool-sdk";
import { isDay, joinLink, localTime } from "./ical.ts";
import type { Calendar, Event } from "./types.ts";

export const calendarProviders = [
  { id: "googlecalendar", name: "Google Calendar", logo: "googlecalendar", aliases: ["gcal"] },
  { id: "outlook", name: "Outlook Calendar", logo: "outlook", aliases: ["outlookcalendar", "microsoftoutlook"] },
];

export type CalendarAccount = { way: ConnectedWay; calendar: string };
const str = (value: unknown, max = 200) => typeof value === "string" ? value.trim().slice(0, max) : "";
const rows = (value: unknown, ...keys: string[]) => {
  if (Array.isArray(value)) return value.map(appObject);
  const row = appObject(value);
  for (const key of keys) if (Array.isArray(row[key])) return (row[key] as unknown[]).map(appObject);
  return [];
};

export async function linkedCalendars(ctx: ToolContext, way: ConnectedWay) {
  const google = way.service === "googlecalendar";
  const result = await useWay(ctx, way, google ? "GOOGLECALENDAR_LIST_CALENDARS" : "OUTLOOK_LIST_CALENDARS", {},
    google ? "list_calendars" : "list_calendars");
  return rows(result, "items", "value", "calendars").flatMap((row) => {
    const id = str(row.id, 900);
    return id ? [{ id, name: str(row.summaryOverride || row.summary || row.name, 80) || way.name }] : [];
  }).slice(0, 10);
}

const clocks: Record<string, string> = {
  "UTC": "UTC", "Pacific Standard Time": "America/Los_Angeles", "Mountain Standard Time": "America/Denver",
  "Central Standard Time": "America/Chicago", "Eastern Standard Time": "America/New_York",
  "GMT Standard Time": "Europe/London", "W. Europe Standard Time": "Europe/Berlin",
  "India Standard Time": "Asia/Kolkata", "Pakistan Standard Time": "Asia/Karachi",
};

function when(value: unknown, allDay: boolean, zone: string) {
  const row = appObject(value);
  const stamp = str(typeof value === "string" ? value : row.date || row.dateTime, 60);
  if (allDay && isDay(stamp.slice(0, 10))) return localTime(stamp.slice(0, 10), "00:00", zone);
  if (!stamp) return new Date(NaN);
  if (/Z$|[+-]\d\d:\d\d$/i.test(stamp)) return new Date(stamp);
  const timezone = str(row.timeZone || row.timezone, 100);
  if (!timezone || timezone === "UTC") return new Date(stamp + "Z");
  try {
    return localTime(stamp.slice(0, 10), stamp.slice(11, 16), clocks[timezone] ?? timezone);
  } catch { return new Date(NaN); }
}

export function normalizeAppEvents(value: unknown, calendar: Calendar, from: Date, to: Date, zone: string): Event[] {
  return rows(value, "items", "value", "events").slice(0, 350).flatMap((row): Event[] => {
    const nativeID = str(row.id, 1200);
    if (!nativeID || row.status === "cancelled" || row.isCancelled === true) return [];
    const all_day = row.isAllDay === true || typeof appObject(row.start).date === "string";
    const start = when(row.start, all_day, zone), end = when(row.end, all_day, zone);
    if (!Number.isFinite(+start) || !Number.isFinite(+end) || start >= to || end <= from) return [];
    const id = createHash("sha256").update(JSON.stringify([calendar.id, nativeID, start.toISOString()])).digest("hex").slice(0, 24);
    const attendees = rows(row.attendees);
    const people = attendees.slice(0, 12).map((person) => {
      const address = appObject(person.emailAddress);
      return str(person.displayName || address.name || person.email || address.address, 80);
    }).filter(Boolean);
    const place = str(typeof row.location === "string" ? row.location : appObject(row.location).displayName);
    const notes = str(row.description || row.bodyPreview, 550);
    return [{ id, calendar_id: calendar.id, title: str(row.summary || row.subject || row.title) || "Calendar event",
      start: start.toISOString(), end: end.toISOString(), all_day, place, notes, color: calendar.color, people,
      join: joinLink(str(row.hangoutLink || appObject(row.onlineMeeting).joinUrl, 500), place, notes),
      todo_id: "", mine: false, ready: "" }];
  });
}

export async function linkedEvents(ctx: ToolContext, account: CalendarAccount, calendar: Calendar, from: Date, to: Date, zone: string) {
  const { way } = account;
  if (way.service === "googlecalendar") {
    const input = { calendarId: account.calendar, timeMin: from.toISOString(), timeMax: to.toISOString(),
      singleEvents: true, orderBy: "startTime", maxResults: 100 };
    const result = await useWay(ctx, way, "GOOGLECALENDAR_EVENTS_LIST", input, "list_events", true);
    return normalizeAppEvents(result, calendar, from, to, zone);
  }
  const result = await useWay(ctx, way, "OUTLOOK_LIST_USER_CALENDAR_VIEW", {
    calendar_id: account.calendar, user_id: "me", start_datetime: from.toISOString(), end_datetime: to.toISOString(), top: 100,
  }, "list_calendar_view", true);
  return normalizeAppEvents(result, calendar, from, to, zone);
}
