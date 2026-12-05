import type { Settings } from "@thirdeye/contract";
import { wallClock, zonedToUtc } from "../time.js";

const CATCH_UP_MS = 2 * 60 * 60_000;

export function heartbeatSchedule(settings: Settings, now: Date): { due?: string; dueSlots: string[]; next: string | null } {
  if (!settings["heartbeat.enabled"]) return { next: null, dueSlots: [] };
  const zone = settings.timezone;
  const today = wallClock(now, zone);
  const instants = new Set<number>();
  for (const offset of [-1, 0, 1, 2]) {
    const day = new Date(Date.UTC(today.year, today.month - 1, today.day + offset));
    for (const { time } of settings["heartbeat.slots"]) {
      const [hour, minute] = time.split(":").map(Number);
      const wall = { year: day.getUTCFullYear(), month: day.getUTCMonth() + 1, day: day.getUTCDate(),
        hour: hour!, minute: minute!, second: 0, millisecond: 0 };
      const instant = zonedToUtc(wall, zone);
      const actual = wallClock(instant, zone);
      // A local time skipped by daylight saving has no occurrence on that date.
      if (actual.hour === hour && actual.minute === minute) instants.add(instant.getTime());
    }
  }
  const ordered = [...instants].sort((a, b) => a - b);
  const time = now.getTime();
  const dueSlots = ordered.filter((slot) => slot <= time && time - slot < CATCH_UP_MS)
    .map((slot) => new Date(slot).toISOString());
  const next = ordered.find((slot) => slot > time);
  return { due: dueSlots.at(-1), dueSlots,
    next: next === undefined ? null : new Date(next).toISOString() };
}
