// Invented hours, to show what it looks like.
import { addDays, dayOf } from "@thirdeye/tool-ui";
import type { State } from "../types.ts";

const state: State = {
  run: null, today: 75, streak: 4, last_minutes: 25,
  week: [50, 0, 110, 95, 140, 60, 75].map((minutes, i) => ({ day: addDays(dayOf(), i - 6), minutes })),
  recent: ["Write the workshop outline", "Taxes", "Answer Priya", "Read chapter 4"].map((title, i) => ({ id: String(i), title, minutes: [50, 25, 15, 50][i]!, at: new Date(Date.now() - (i * 9 + 1) * 3_600_000).toISOString(), finished: i !== 1, note: "" })),
};
const put = (patch: Partial<State>) => structuredClone(Object.assign(state, patch));

export const demo = {
  state: () => structuredClone(state),
  start: ({ minutes, title = "", todo_id = "" }: { minutes: number; title?: string; todo_id?: string }) => put({ run: { id: "run", title, todo_id, minutes, started: new Date().toISOString(), paused_at: "", paused_ms: 0 } }),
  pause: () => put({ run: { ...state.run!, paused_at: new Date().toISOString() } }),
  resume: () => put({ run: { ...state.run!, paused_ms: state.run!.paused_ms + Date.now() - Date.parse(state.run!.paused_at), paused_at: "" } }),
  stop: () => put({ run: null }),
};
