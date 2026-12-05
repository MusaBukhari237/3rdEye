/** Input validation shared by the REST routes and the MCP tools. Unknown keys are dropped. */
import { COVER_ART } from "@thirdeye/contract";
import { MODEL_ROLES } from "@thirdeye/contract/agents";
import { z } from "zod";
import { isValidTimeZone } from "./time.js";

export const todoStatus = z.enum(["open", "done"]);
export const source = z.enum(["me", "brain", "library", "hq", "job"]);

const title = z.string().trim().min(1, "title is required").max(500);
const description = z.string().max(20_000);
const project = z.string().trim().max(200);
const priority = z.number().int().min(0).max(3);
/** ISO 8601; null or "" clears it. Parsed (with the user's timezone) in the repository. */
const date = z.string().max(64).nullable();

export const fileId = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/);
export const repeat = z.string().refine((value) => {
  if (value === "daily" || value === "weekdays") return true;
  if (/^monthly:(?:[1-9]|[12]\d|3[01])$/.test(value)) return true;
  if (!/^weekly:(?:mon|tue|wed|thu|fri|sat|sun)(?:,(?:mon|tue|wed|thu|fri|sat|sun))*$/.test(value)) return false;
  const days = value.slice(7).split(",");
  return new Set(days).size === days.length;
}, "use daily, weekdays, weekly:mon,thu or monthly:15").nullable();

const short = (max: number) => z.string().trim().max(max);
const hex = z.string().regex(/^#[0-9a-f]{6}$/i);
const tint = hex.optional();
/** What to draw on a to-do's card. See Thumb in the contract. */
export const thumb = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("art"), name: z.enum(COVER_ART) }),
  z.object({
    kind: z.literal("image"), url: z.string().regex(/^\/files\/[0-9A-HJKMNP-TV-Z]{26}$/), tint,
    focus: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]).optional(), made: z.boolean().optional(),
  }),
  z.object({ kind: z.literal("logos"), from: short(40).min(1), to: short(40).optional(), label: short(60).optional() }),
  z.object({
    kind: z.literal("message"), app: z.enum(["whatsapp", "email", "slack", "sms", "telegram", "instagram", "ai"]),
    from: short(60), text: short(240).min(1), avatar: z.string().regex(/^\/files\/[0-9A-HJKMNP-TV-Z]{26}$/).optional(), at: short(40).optional(),
  }),
  z.object({ kind: z.literal("note"), title: short(90).min(1), lines: z.array(short(120)).max(5), tint }),
  z.object({
    kind: z.literal("chart"), chart: z.enum(["bars", "line", "ring"]), values: z.array(z.number()).min(1).max(24),
    label: short(60), big: short(16).optional(), tint,
  }),
  z.object({ kind: z.literal("big"), text: short(16).min(1), label: short(60), tint }),
]);
export const todoOrigin = z.object({
  label: short(120).min(1), url: z.string().max(4096).regex(/^(?:https?:\/\/|\/(?!\/)|$)/, "must be a link or a page in the app"),
  tool_id: short(80).optional(),
});

export const todoCreate = z.object({
  thumb: thumb.nullable().optional(),
  origin: todoOrigin.nullable().optional(),
  title,
  gist: z.string().trim().max(160).regex(/^[^\r\n]*$/, "gist must be one line").optional(),
  stage: z.enum(["todo", "doing", "waiting"]).optional(),
  cover: z.string().max(64).refine((value) =>
    value === "" || (value.startsWith("/files/") && fileId.safeParse(value.slice(7)).success)
    || COVER_ART.some((name) => value === `art:${name}`), "use an uploaded image or a built-in art name").optional(),
  steps: z.array(z.object({ text: z.string().trim().min(1).max(500), done: z.boolean() })).max(100).optional(),
  repeat: repeat.optional(),
  description: description.optional(),
  project: project.optional(),
  priority: priority.optional(),
  due_at: date.optional(),
  remind_at: date.optional(),
  source: source.optional(),
});

export const todoPatch = todoCreate.partial().extend({
  status: todoStatus.optional(),
  reminded_at: date.optional(),
});

export const httpUrl = z
  .string()
  .trim()
  .max(4096)
  .refine((value) => {
    const url = URL.parse(value);
    return url !== null && (url.protocol === "http:" || url.protocol === "https:");
  }, "must be an http(s) link");

const model = z.string().trim().max(300).regex(/^[^/\s]+\/\S+$/, 'must look like "provider/model"');

const modelChoice = z.union([z.literal(""), z.literal("off"), model]);
const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "use HH:MM");
const places = z.object({ app: z.boolean(), push: z.boolean(), desktop: z.boolean() });

/** Known settings are checked; other keys are stored as given. */
export const settingsPatch = z
  .object({
    ...Object.fromEntries(MODEL_ROLES.map((role) => [`models.${role}`, modelChoice.optional()])),
    ...Object.fromEntries(MODEL_ROLES.map((role) => [`effort.${role}`, z.string().max(40).optional()])),
    "models.starred": z.array(model).max(200).optional(),
    "owner.name": z.string().trim().max(120).regex(/^[^\p{Cc}]*$/u, "must be a single line").optional(),
    timezone: z.string().refine(isValidTimeZone, "is not a known IANA timezone").optional(),
    "nav.order": z.array(z.string().max(80)).max(60).optional(),
    "heartbeat.enabled": z.boolean().optional(),
    "heartbeat.slots": z.array(z.object({ time: clock, off: z.array(z.string().max(80)).max(60) })).max(24).optional(),
    "auto.captures": z.boolean().optional(),
    "auto.heartbeat": z.boolean().optional(),
    "auto.thumbs": z.boolean().optional(),
    "auto.tools": z.boolean().optional(),
    "dates.language": z.string().max(35).refine((value) => {
      try { return !value || Intl.getCanonicalLocales(value).length === 1; } catch { return false; }
    }, "use a valid language code").optional(),
    "auto.images": z.enum(["off", "ask", "on"]).optional(),
    notices: z.object({
      kinds: z.object({ reminder: places, heartbeat: places, capture: places, chat: places, permission: places, tool: places }),
      quiet_when_open: z.boolean(),
      quiet_hours: z.object({ from: clock, to: clock }).nullable(),
    }).optional(),
    shortcuts: z.record(z.string().max(120), z.string().max(60)).optional(),
    onboarding: z.object({ done: z.boolean(), step: z.enum(["welcome", "ai", "pictures", "memory", "routines", "tools", "build"]) }).optional(),
  })
  .catchall(z.json());

export const pushSubscribe = z.object({
  endpoint: z
    .string()
    .max(2048)
    .refine((value) => URL.parse(value)?.protocol === "https:", "must be an https URL"),
  keys: z.object({ p256dh: z.string().min(1).max(256), auth: z.string().min(1).max(128) }),
});

export const notePath = z.string().min(1).max(1000);
export const noteContent = z.string().max(1024 * 1024);
export const noteHash = z.string().regex(/^[a-f0-9]{64}$/);
export const memoryWrite = z.object({ path: notePath, content: noteContent, base_hash: noteHash.optional() });
export const memoryAppend = z.object({ path: notePath, text: z.string().min(1).max(20_000) });
export const memoryMove = z.object({ from: notePath, to: notePath });
export const memoryRestore = z.object({ path: notePath, id: z.string().min(1).max(64) });
export const memoryQuery = z.string().max(500);
export const activityLimit = z.coerce.number().int().min(1).max(200).default(50);
