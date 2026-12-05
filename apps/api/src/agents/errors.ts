import { AgentError } from "../context.js";
import { AcpError } from "./acp.js";

export class SignInError extends AgentError {
  constructor() { super("Sign in to this account in Settings, then try again."); }
}

export class UsageLimitError extends AgentError {
  constructor(retryAt?: Date) { super("This account has reached its usage limit. Try again later.", retryAt); }
}

const limitPattern = /usage limit|rate.limit|hit your limit|\d+-hour limit|out of usage credits|quota|resource.exhausted|too many requests|\b429\b/i;

export function retryTime(text: string, now = new Date()): Date | undefined {
  if (!limitPattern.test(text)) return;
  const iso = /\b(20\d\d-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d))\b/i.exec(text)?.[1];
  if (iso && Date.parse(iso) > now.getTime()) return new Date(iso);
  const timestamp = /(?:resets?_at|retry_at)["'\s:=]+(\d{10,13})\b/i.exec(text)?.[1];
  if (timestamp) {
    const when = timestamp.length === 10 ? Number(timestamp) * 1000 : Number(timestamp);
    if (when > now.getTime()) return new Date(when);
  }
  const relative = /(?:try again|retry|reset(?:s)?)\s+(?:after|in)\s+(\d+(?:\.\d+)?)\s*(seconds?|minutes?|hours?|days?|[smhd])\b/i.exec(text);
  if (relative?.[2]) {
    const units: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
    return new Date(now.getTime() + Number(relative[1]) * units[relative[2][0]!.toLowerCase()]!);
  }
  const clock = /resets?\s+(?:(\w{3,9}\s+\d{1,2})[,]?\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s*\(([^)]+)\)/i.exec(text);
  if (!clock) return;
  try {
    const local = new Intl.DateTimeFormat("en-US", { timeZone: clock[5]!, hourCycle: "h23", year: "numeric", month: "numeric",
      day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
    const fields = (date: Date) => Object.fromEntries(local.formatToParts(date).map((part) => [part.type, Number(part.value)]));
    const civil = (date: Date) => {
      const p = fields(date);
      return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour, p.minute, p.second);
    };
    const date = fields(now);
    const hour = (Number(clock[2]) % 12) + (/pm/i.test(clock[4]!) ? 12 : 0);
    const base = clock[1] ? Date.parse(clock[1] + " " + date.year + " UTC") : Date.UTC(date.year!, date.month! - 1, date.day!);
    const guess = base + hour * 3_600_000 + Number(clock[3] ?? 0) * 60_000;
    const offset = civil(new Date(guess)) - guess;
    const time = guess - offset;
    if (!Number.isFinite(time)) return;
    return new Date(time > now.getTime() ? time : time + 86_400_000);
  } catch { /* No usable time zone. */ }
}

export function usageLimit(error: unknown): UsageLimitError | undefined {
  let text: string;
  try { text = typeof error === "string" ? error : JSON.stringify(error ?? ""); }
  catch { return; }
  text = text.slice(0, 8_000);
  if (limitPattern.test(text)) return new UsageLimitError(retryTime(text));
}

export function agentError(error: unknown, signal?: AbortSignal): AgentError {
  if (signal?.aborted) return new AgentError((signal.reason as Error)?.name === "TimeoutError"
    ? "The reply took too long. Try again." : "Stopped.");
  if (error instanceof AgentError) return error;
  const message = error instanceof Error ? error.message : "";
  const limit = usageLimit(message);
  if (limit) return limit;
  if ((error instanceof AcpError && error.code === -32000) || /auth(?:entication)? required|not logged in|not signed in|unauthenticated|unauthorized|login required|\b401\b/i.test(message)) return new SignInError();
  return new AgentError("The AI could not finish its reply. Try again.");
}
