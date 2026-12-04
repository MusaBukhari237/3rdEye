import { describe, expect, it } from "vitest";
import {
  addDays,
  dayKey,
  endOfToday,
  formatWhen,
  isoToLocalInput,
  isValidTimeZone,
  localInputToIso,
  reminderPreset,
  safeTimeZone,
} from "@/lib/time";

const KHI = "Asia/Karachi"; // UTC+5, no daylight saving
const NY = "America/New_York";

describe("time zones", () => {
  it("falls back to the time zone of the device for bad values", () => {
    const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(isValidTimeZone("Mars/Base")).toBe(false);
    expect(safeTimeZone("Mars/Base")).toBe(device);
    expect(safeTimeZone(undefined)).toBe(device);
    expect(safeTimeZone(NY)).toBe(NY);
  });

  it("converts between UTC and the datetime-local value", () => {
    expect(isoToLocalInput("2026-12-01T16:00:00.000Z", KHI)).toBe("2026-12-01T21:00");
    expect(localInputToIso("2026-12-01T21:00", KHI)).toBe("2026-12-01T16:00:00.000Z");
    expect(isoToLocalInput(null, KHI)).toBe("");
  });

  it("crosses the date line of a day correctly", () => {
    expect(isoToLocalInput("2026-12-31T20:30:00.000Z", KHI)).toBe("2027-01-01T01:30");
    expect(dayKey(new Date("2026-12-31T20:30:00.000Z"), KHI)).toBe("2027-01-01");
    expect(dayKey(new Date("2026-12-31T20:30:00.000Z"), "UTC")).toBe("2026-12-31");
  });

  it("handles daylight saving", () => {
    expect(localInputToIso("2027-01-15T09:00", NY)).toBe("2027-01-15T14:00:00.000Z");
    expect(localInputToIso("2027-07-15T09:00", NY)).toBe("2027-07-15T13:00:00.000Z");
    // The day clocks spring forward (14 Mar 2027): 9am is already on summer time.
    expect(localInputToIso("2027-03-14T09:00", NY)).toBe("2027-03-14T13:00:00.000Z");
    // 02:30 does not exist that day; it must still give a valid nearby instant.
    const gap = localInputToIso("2027-03-14T02:30", NY)!;
    expect(["2027-03-14T06:30:00.000Z", "2027-03-14T07:30:00.000Z"]).toContain(gap);
  });

  it("ignores incomplete or impossible input", () => {
    expect(localInputToIso("", KHI)).toBeNull();
    expect(localInputToIso("0002-12-01T10:00", KHI)).toBeNull();
    expect(localInputToIso("not a date", KHI)).toBeNull();
  });

  it("adds days across months", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
  });

  it("puts the end of today at 23:59 in the zone", () => {
    expect(endOfToday(new Date("2026-12-01T20:00:00.000Z"), KHI)).toBe("2026-12-02T18:59:00.000Z");
  });
});

describe("reminder presets", () => {
  const afternoon = new Date("2026-12-01T10:00:20.000Z"); // 15:00 in Karachi

  it("in 1 hour, rounded up to a whole minute", () => {
    expect(reminderPreset("1h", afternoon, KHI)).toBe("2026-12-01T11:01:00.000Z");
  });

  it("tonight at 9pm", () => {
    expect(reminderPreset("tonight", afternoon, KHI)).toBe("2026-12-01T16:00:00.000Z");
    expect(reminderPreset("tonight", new Date("2026-12-01T16:00:00.000Z"), KHI)).toBeNull();
  });

  it("tomorrow at 9am", () => {
    expect(reminderPreset("tomorrow", afternoon, KHI)).toBe("2026-12-02T04:00:00.000Z");
    // 01:00 on 2 Dec in Karachi: "tomorrow" is 3 Dec.
    expect(reminderPreset("tomorrow", new Date("2026-12-01T20:00:00.000Z"), KHI)).toBe("2026-12-03T04:00:00.000Z");
  });
});

describe("formatWhen", () => {
  const now = new Date("2026-12-01T10:00:00.000Z");

  it("names nearby days and hides the end-of-day time", () => {
    expect(formatWhen("2026-12-01T18:59:00.000Z", KHI, now)).toBe("Today");
    expect(formatWhen("2026-12-01T16:00:00.000Z", KHI, now)).toBe("Today 9:00 PM");
    expect(formatWhen("2026-12-02T04:00:00.000Z", KHI, now)).toBe("Tomorrow 9:00 AM");
    expect(formatWhen("2026-11-30T18:59:00.000Z", KHI, now)).toBe("Yesterday");
  });

  it("shows the date further away, with the year only when it differs", () => {
    expect(formatWhen("2026-12-07T18:59:00.000Z", KHI, now)).toBe("Mon 7 Dec");
    expect(formatWhen("2027-01-05T18:59:00.000Z", KHI, now)).toBe("5 Jan 2027");
    expect(formatWhen("2026-09-07T18:59:00.000Z", KHI, now)).toBe("Mon 7 Sep");
  });
});
