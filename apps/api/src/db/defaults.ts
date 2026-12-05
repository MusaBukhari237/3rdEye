import type { Settings } from "@thirdeye/contract";
import { isValidTimeZone } from "../time.js";

export const DEFAULT_SETTINGS: Settings = {
  /** Saved on the first start; afterwards the owner changes it in Settings. */
  timezone: isValidTimeZone(process.env.DEFAULT_TIMEZONE ?? "") ? process.env.DEFAULT_TIMEZONE! : "UTC",
  "owner.name": "",
  onboarding: { done: false, step: "welcome" },
  "nav.order": ["today", "todos", "memory", "chat", "capture"],
  "heartbeat.enabled": true,
  "heartbeat.slots": [{ time: "09:00", off: [] }, { time: "18:00", off: [] }],
  "auto.captures": true,
  "auto.heartbeat": true,
  "auto.thumbs": true,
  "auto.images": "ask",
  notices: {
    kinds: {
      reminder: { app: true, push: true, desktop: true },
      heartbeat: { app: true, push: false, desktop: true },
      capture: { app: true, push: false, desktop: false },
      chat: { app: true, push: false, desktop: true },
      permission: { app: true, push: true, desktop: true },
      tool: { app: true, push: false, desktop: true },
    },
    quiet_when_open: true,
    quiet_hours: null,
  },
  shortcuts: {},
};
