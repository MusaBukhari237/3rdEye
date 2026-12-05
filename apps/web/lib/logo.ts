// App logos by the name people use for them.
import { LOGOS } from "./logos";

const ALIAS: Record<string, string> = {
  outlook: "microsoftoutlook", hotmail: "microsoftoutlook", teams: "microsoftteams", excel: "microsoftexcel", word: "microsoftword",
  onedrive: "microsoftonedrive", twitter: "x", chatgpt: "openai", codex: "openai", gpt: "openai", gemini: "googlegemini",
  antigravity: "googlegemini", claudecode: "claude", claudeai: "claude", chrome: "googlechrome", meet: "googlemeet", gcal: "googlecalendar",
  drive: "googledrive", docs: "googledocs", sheets: "googlesheets", maps: "googlemaps", playstore: "googleplay", postgres: "postgresql",
  neon: "postgresql", metaads: "meta", facebookads: "meta", messages: "messenger", mail: "gmail", email: "gmail", googlemail: "gmail", live: "microsoftoutlook", microsoft: "windows", proton: "protonmail", booking: "bookingdotcom", fly: "flydotio", aws: "amazon", excelsheet: "microsoftexcel",
};

const COLORS = ["#3457e0", "#0f8f7a", "#c2476b", "#8a4fe0", "#c26a17", "#1d7fb8"];

export interface LogoInfo {
  name: string;
  color: string;
  /** null = draw its first letter. */
  src: string | null;
}

export function logoOf(app: string): LogoInfo {
  const plain = app.toLowerCase().replace(/[^a-z0-9]/g, "");
  const slug = ALIAS[plain] ?? plain;
  const logo = Object.hasOwn(LOGOS, slug) ? LOGOS[slug] : undefined;
  if (logo) return { name: logo[0], color: logo[1], src: `/logos/${slug}.svg` };
  let hash = 0;
  for (const char of plain) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return { name: app, color: COLORS[hash % COLORS.length]!, src: null };
}

/** "billing@mail.netflix.com" → "netflix", "shop.example.co.uk" → "example", "Netflix" → "Netflix". */
export function brandOf(name: string): string {
  const host = name.trim().replace(/^.*@/, "").replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (!/^[\w-]+(\.[\w-]+)+$/.test(host)) return name;
  const parts = host.toLowerCase().split(".").slice(0, -1);
  if (parts.length > 1 && /^(co|com|net|org|gov|ac)$/.test(parts.at(-1)!)) parts.pop();
  return parts.at(-1)!;
}
