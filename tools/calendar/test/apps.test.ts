import assert from "node:assert/strict";
import test from "node:test";
import { appPayload, appWays, chooseWay, type ToolContext } from "@thirdeye/tool-sdk";
import { calendarProviders, normalizeAppEvents } from "../src/apps.ts";

test("lists eligible App accounts and offers sign-in when the selected account needs it", async () => {
  const link = { id: "example", type: "composio", name: "Work", logo: "composio", status: "ready", account: "",
    inside: [{ id: "googlecalendar", name: "Google Calendar", logo: "googlecalendar", connected: false },
      { id: "gmail", name: "Gmail", logo: "gmail", connected: true }] } as const;
  const ctx = { apps: { list: async () => [link], connect: async (id: string, provider: string) => {
    assert.equal(id, "example");
    assert.equal(provider, "googlecalendar");
    return { sign_in: "https://connect.example.test/link" };
  } } } as unknown as ToolContext;
  assert.deepEqual((await appWays(ctx, calendarProviders)).map(({ id, ready }) => [id, ready]), [["example/googlecalendar", false]]);
  assert.deepEqual(await chooseWay(ctx, calendarProviders, "example/googlecalendar"), { sign_in: "https://connect.example.test/link" });
});

test("maps a Google Calendar result and an Outlook meeting to the same event shape", () => {
  const calendar = { id: "sample", name: "Example", color: "#245599", on: true,
    kind: "google" as const, problem: "", checked: "" };
  const raw = { structuredContent: { data: { results: [{ tool_slug: "GOOGLECALENDAR_EVENTS_LIST",
    response: { successful: true, data: { items: [{ id: "x", summary: "Away", start: { date: "2026-04-02" }, end: { date: "2026-04-03" } },
      { id: "c", status: "cancelled" }] } } }] } } };
  const start = new Date("2026-04-02T00:00:00Z"), finish = new Date("2026-04-03T00:00:00Z");
  const first = normalizeAppEvents(appPayload(raw), calendar, start, finish, "Asia/Karachi");
  assert.equal(first.length, 1);
  assert.equal(first[0]!.start, "2026-04-01T19:00:00.000Z");
  assert.equal(first[0]!.all_day, true);
  const outlook = normalizeAppEvents({ value: [{ id: "y", subject: "Meet", start: { dateTime: "2026-04-02T09:00:00", timeZone: "Eastern Standard Time" },
    end: { dateTime: "2026-04-02T10:00:00", timeZone: "Eastern Standard Time" },
    onlineMeeting: { joinUrl: "https://teams.microsoft.com/a" } }] }, calendar, start, finish, "UTC")[0]!;
  assert.equal(outlook.start, "2026-04-02T13:00:00.000Z");
  assert.equal(outlook.join, "https://teams.microsoft.com/a");
});
