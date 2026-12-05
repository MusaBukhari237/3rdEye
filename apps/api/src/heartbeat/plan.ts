import { parse, type ParseError } from "jsonc-parser";
import { z } from "zod";
import { memoryAppend, thumb, todoCreate } from "../schemas.js";

const id = z.string().min(1).max(128);
const title = z.string().trim().min(1).max(500);
const detail = z.string().trim().max(4_000);
const href = z.string().max(2_048).refine((value) =>
  /^\/(?![\/\\])[^\\\x00-\x20]*$/.test(value) || /^https?:$/.test(URL.parse(value)?.protocol ?? ""),
"Use a page in 3rdEye or a web link");

export const finding = z.object({
  title, detail, url: href.optional(), todo_id: id.optional(), thumb: thumb.optional(),
});

const action = z.discriminatedUnion("type", [
  todoCreate.omit({ source: true, cover: true }).safeExtend({ type: z.literal("todo_add") }).strict(),
  z.strictObject({ type: z.literal("reminder_add"), todo_id: id, remind_at: z.string().min(1).max(64) }),
  memoryAppend.strict().safeExtend({ type: z.literal("memory_append") }),
  finding.strict().safeExtend({ type: z.literal("heartbeat_finding"), source: id.optional() }),
  z.strictObject({ type: z.literal("suggest"), source: id.optional(), title, detail, url: href.optional(), thumb: thumb.optional() }),
]);
const plan = z.object({ summary: z.string().max(1_500).catch(""), actions: z.array(z.unknown()) });
export type BeatAction = z.output<typeof action>;

/** Only there to look nice. A wrong one shouldn't cost the whole action. */
const EXTRAS = new Set(["origin", "thumb", "url", "gist", "stage", "priority", "repeat", "steps", "link_cover"]);
function readAction(item: unknown) {
  const first = action.safeParse(item);
  if (first.success || !item || typeof item !== "object") return first;
  const wrong = new Set(first.error.issues.flatMap((issue) => (issue.code === "unrecognized_keys" && !issue.path.length ? issue.keys : [String(issue.path[0])])));
  const rest = Object.fromEntries(Object.entries(item).filter(([key]) => !wrong.has(key)));
  const unknown = first.error.issues.some((issue) => issue.code === "unrecognized_keys");
  return [...wrong].every((key) => EXTRAS.has(key) || unknown) ? action.safeParse(rest) : first;
}

// Replies can have prose and fences around the plan. Quoted braces belong to the JSON string.
export function readPlan(reply: string) {
  const text = reply.slice(0, 60_000);
  let start = -1;
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const character = text[i]!;
    if (depth && quoted) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') quoted = false;
      continue;
    }
    if (character === '"' && depth) quoted = true;
    if (character === "{") {
      if (!depth) start = i;
      depth++;
    }
    if (character === "}" && depth && --depth === 0) {
      try {
        const errors: ParseError[] = [];
        const parsed = plan.safeParse(parse(text.slice(start, i + 1), errors, { allowTrailingComma: true }));
        if (parsed.success) return {
          summary: parsed.data.summary,
          actions: parsed.data.actions.slice(0, 30).map(readAction),
          extra: Math.max(0, parsed.data.actions.length - 30),
        };
      } catch { /* Keep looking for the plan. */ }
    }
  }
  return null;
}
