import assert from "node:assert/strict";
import test from "node:test";
import { expandFeed, localTime, parseFeed } from "../src/ical.ts";
import { openSlots } from "../src/server.ts";
import type { Calendar } from "../src/types.ts";

const feed: Calendar = { id: "sample", name: "Work", kind: "other", problem: "", on: true, checked: "", color: "#ef476f" };
const lines = (...value: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Fixture//EN", ...value, "END:VCALENDAR", ""].join("\r\n");

test("expands weekly meetings across daylight saving, honouring skipped and moved occurrences", () => {
  const ics = lines(
    "BEGIN:VEVENT", "UID:meeting", "DTSTAMP:20250301T000000Z", "DTSTART;TZID=America/New_York:20250302T090000",
    "DTEND;TZID=America/New_York:20250302T100000", "RRULE:FREQ=WEEKLY;COUNT=4",
    "EXDATE;TZID=America/New_York:20250316T090000", "SUMMARY:Stand-up", "END:VEVENT",
    "BEGIN:VEVENT", "UID:meeting", "DTSTAMP:20250301T000000Z", "RECURRENCE-ID;TZID=America/New_York:20250323T090000",
    "DTSTART;TZID=America/New_York:20250323T103000", "DTEND;TZID=America/New_York:20250323T113000", "SUMMARY:Moved", "END:VEVENT",
  );
  const zone = "America/New_York";
  const events = expandFeed(parseFeed(ics, zone), feed, new Date("2025-03-01"), new Date("2025-04-01"), zone);
  assert.deepEqual(events.map(({ title, start }) => [title, start]), [
    ["Stand-up", "2025-03-02T14:00:00.000Z"], ["Stand-up", "2025-03-09T13:00:00.000Z"],
    ["Moved", "2025-03-23T14:30:00.000Z"],
  ]);
});

test("keeps floating and all-day entries on the owner's calendar day", () => {
  const ics = lines(
    "BEGIN:VEVENT", "UID:all-day", "DTSTAMP:20250301T000000Z", "DTSTART;VALUE=DATE:20250311",
    "DTEND;VALUE=DATE:20250312", "SUMMARY:Time out", "END:VEVENT",
    "BEGIN:VEVENT", "UID:floating", "DTSTAMP:20250301T000000Z", "DTSTART:20250311T090000",
    "DTEND:20250311T100000", "SUMMARY:One appointment", "END:VEVENT",
  );
  const zone = "Asia/Karachi";
  const events = expandFeed(parseFeed(ics, zone), feed, localTime("2025-03-11", "00:00", zone), localTime("2025-03-12", "00:00", zone), zone);
  assert.deepEqual(events.map(({ start, all_day }) => [start, all_day]), [
    ["2025-03-10T19:00:00.000Z", true], ["2025-03-11T04:00:00.000Z", false],
  ]);
});

test("finds free time around overlapping events", () => {
  const date = (time: string) => "2025-03-01T" + time + ":00.000Z";
  const from = new Date(date("09:00")), to = new Date(date("17:00"));
  assert.deepEqual(openSlots([
    { start: date("13:00"), end: date("17:30") },
    { start: date("08:30"), end: date("09:20") },
    { start: date("09:10"), end: date("10:00") },
    { start: date("10:10"), end: date("11:00") },
  ], from, to, 30), [{ start: date("11:00"), end: date("13:00") }]);
});
