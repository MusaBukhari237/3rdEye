import type { z } from "zod";

/** Try the whole reply first, then complete nested objects/arrays without confusing braces in strings. */
export function findJson<T>(reply: string, schema: z.ZodType<T>): { value: T } | { problem: string } {
  let problem = "No complete JSON value was found.";
  const test = (text: string): { value: T } | undefined => {
    try {
      const result = schema.safeParse(JSON.parse(text));
      if (result.success) return { value: result.data };
      problem = result.error.issues.slice(0, 8).map(({ path, message }) => (path.join(".") || "value") + " " + message).join(". ");
    } catch { /* Continue to the next candidate. */ }
  };
  const text = reply.slice(0, 240_000).trim();
  const direct = test(text);
  if (direct) return direct;
  for (const fence of text.matchAll(/(?:^|\n)\x60{3}(?:json)?[ \t]*\r?\n([\s\S]*?)\x60{3}/gi)) {
    const found = test(fence[1]!);
    if (found) return found;
  }
  const stack: { at: number; end: string }[] = [];
  let quoted = false;
  let escaped = false;
  let attempts = 0;
  let attemptedBytes = 0;
  for (let i = 0; i < text.length && attempts < 200 && attemptedBytes < 1_000_000; i++) {
    const char = text[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"' && stack.length) quoted = true;
    else if (char === "{" || char === "[") stack.push({ at: i, end: char === "{" ? "}" : "]" });
    else if (char === "}" || char === "]") {
      const open = stack.pop();
      if (open?.end !== char) stack.length = 0;
      else {
        attempts++;
        attemptedBytes += i + 1 - open.at;
        const found = test(text.slice(open.at, i + 1));
        if (found) return found;
      }
    }
  }
  for (const match of text.matchAll(/(?:^|\s)("(?:[^"\\]|\\.)*"|true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)(?=\s|[.,!?;:]|$)/g)) {
    if (attempts++ >= 200) break;
    const found = test(match[1]!);
    if (found) return found;
  }
  return { problem };
}
