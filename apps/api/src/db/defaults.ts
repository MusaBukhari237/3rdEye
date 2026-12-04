import type { Settings } from "@thirdeye/contract";
import { isValidTimeZone } from "../time.js";

export const DEFAULT_SETTINGS: Settings = {
  "models.brain": "openai/gpt-6.1-terra",
  "models.hq": "openai/gpt-6.2-sol",
  "models.library": "openai/gpt-6-luna",
  "models.media": "google/gemini-4-hydrogen",
  "models.media_api": "gemini-3.5-flash-lite",
  "models.heartbeat": "openai/gpt-6.1-terra",
  "heartbeat.enabled": true,
  "heartbeat.times": ["09:00", "18:00"],
  "heartbeat.sources": ["todos", "memory"],
  "models.fallback": "openrouter/openai/gpt-6-luna",
  "media.route": "antigravity",
  /** Saved on the first start; afterwards the owner changes it in Settings. */
  timezone: isValidTimeZone(process.env.DEFAULT_TIMEZONE ?? "") ? process.env.DEFAULT_TIMEZONE! : "UTC",
  "owner.name": "",
  "instagram.cookies": "",
};
