/** Input validation shared by the REST routes and the MCP tools. Unknown keys are dropped. */
import { COVER_ART } from "@thirdeye/contract";
import { z } from "zod";
import { isValidTimeZone } from "./time.js";

export const todoStatus = z.enum(["open", "done"]);
export const source = z.enum(["me", "brain", "library", "hq", "job"]);
export const agentName = z.enum(["hq", "brain", "library"]);
export const captureStatus = z.enum(["new", "processed", "dismissed"]);
export const libraryStatus = z.enum(["queued", "downloading", "analyzing", "filing", "done", "failed"]);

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

export const todoCreate = z.object({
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

export const captureCreate = z.object({
  kind: z.enum(["text", "link"]),
  content: z.string().trim().min(1, "content is required").max(100_000),
});

export const capturePatch = z.object({
  status: captureStatus.optional(),
  note: z.string().max(20_000).optional(),
});

export const httpUrl = z
  .string()
  .trim()
  .max(4096)
  .refine((value) => {
    const url = URL.parse(value);
    return url !== null && (url.protocol === "http:" || url.protocol === "https:");
  }, "must be an http(s) link");

export const libraryAdd = z.object({ urls: z.array(httpUrl).min(1).max(100) });

export const libraryPatch = z.object({
  department: z.string().trim().max(120).optional(),
  category: z.string().trim().max(120).optional(),
  topic: z.string().trim().max(200).optional(),
  summary: z.string().max(5_000).optional(),
  note_path: z.string().trim().max(1_000).optional(),
  status: libraryStatus.optional(),
  error: z.string().max(2_000).optional(),
});

const model = z.string().trim().max(300).regex(/^[^/\s]+\/\S+$/, 'must look like "provider/model"');

/** Known settings are checked; other keys are stored as given. */
export const settingsPatch = z
  .object({
    "models.brain": model.optional(),
    "models.hq": model.optional(),
    "models.library": model.optional(),
    "models.media": model.optional(),
    "models.fallback": model.optional(),
    "models.heartbeat": model.optional(),
    "heartbeat.enabled": z.boolean().optional(),
    "heartbeat.times": z.array(z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "use HH:MM")).max(24).optional(),
    "heartbeat.sources": z.array(z.enum(["todos", "memory", "chats", "email"])).max(4).optional(),
    "models.media_api": z.string().trim().min(1).max(200).regex(/^\S+$/, "must be a Gemini model id").optional(),
    "media.route": z.enum(["antigravity", "gemini_api"]).optional(),
    "owner.name": z.string().trim().max(120).regex(/^[^\p{Cc}]*$/u, "must be a single line").optional(),
    timezone: z.string().refine(isValidTimeZone, "is not a known IANA timezone").optional(),
    "instagram.cookies": z.string().max(500_000).optional(),
  })
  .catchall(z.json());

export const pushSubscribe = z.object({
  endpoint: z
    .string()
    .max(2048)
    .refine((value) => URL.parse(value)?.protocol === "https:", "must be an https URL"),
  keys: z.object({ p256dh: z.string().min(1).max(256), auth: z.string().min(1).max(128) }),
});

export const oauthStart = z.object({ method: z.number().int().min(0).max(20) });
export const oauthFinish = oauthStart.extend({ code: z.string().trim().max(4096).optional() });
export const apiKey = z.object({
  key: z.string().trim().min(1).max(4096).regex(/^[!-~]+$/, "must contain printable characters without spaces").optional(),
  base_url: z.string().trim().min(1).max(2048).optional(),
});
export const providerId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/, "is not a provider id");

export const chatCreate = z.object({ agent: agentName, title: z.string().trim().max(200).optional() });

export const chatSend = z
  .object({
    text: z.string().max(200_000),
    context: z.object({
      page: z.enum(["today", "todos", "memory", "library", "other"]),
      todo_id: z.string().min(1).max(128).optional(),
      note_path: z.string().min(1).max(1000).optional(),
    }).optional(),
    model: model.optional(),
    effort: z.enum(["low", "medium", "high"]).optional(),
    files: z
      .array(
        z.object({
          mime: z.string().regex(/^[\w.+-]+\/[\w.+-]+$/, "is not a mime type"),
          // file: URLs are refused: they would read files on the OpenCode server.
          url: z.string().regex(/^(data:|https:\/\/)/, "must be a data: or https: URL"),
        }),
      )
      .max(10)
      .optional(),
  })
  .refine((v) => v.text.trim() !== "" || (v.files?.length ?? 0) > 0, "Send some text or a file");

export const notePath = z.string().min(1).max(1000);
export const noteContent = z.string().max(1024 * 1024);
export const noteHash = z.string().regex(/^[a-f0-9]{64}$/);
export const memoryWrite = z.object({ path: notePath, content: noteContent, base_hash: noteHash.optional() });
export const memoryAppend = z.object({ path: notePath, text: z.string().min(1).max(20_000) });
export const memoryMove = z.object({ from: notePath, to: notePath });
export const memoryRestore = z.object({ path: notePath, id: z.string().min(1).max(64) });
export const memoryQuery = z.string().max(500);
export const activityLimit = z.coerce.number().int().min(1).max(200).default(50);
export const finding = z.object({
  source: z.enum(["todos", "memory", "chats", "email"]),
  title,
  detail: z.string().trim().min(1).max(5000),
  url: httpUrl.optional(),
  todo_id: z.string().min(1).max(128).nullable().optional(),
});
export const findingPatch = z.object({ state: z.enum(["new", "kept", "dismissed"]) });
export const signals = z.object({
  source: z.literal("chats"),
  items: z.array(z.object({
    key: z.string().trim().min(1).max(500),
    title,
    detail: z.string().max(20_000),
    url: httpUrl.optional(),
    at: z.iso.datetime({ offset: true }),
  })).max(200),
});
