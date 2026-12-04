import { createHash, timingSafeEqual } from "node:crypto";
import type { Context, MiddlewareHandler } from "hono";
import type { z } from "zod";
import { badRequest } from "../errors.js";

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Compare secrets in constant time (hashing first makes the lengths equal). */
export function sameSecret(a: string, b: string): boolean {
  return timingSafeEqual(digest(a), digest(b));
}

export function bearerAuth(token: string): MiddlewareHandler {
  return async (c, next) => {
    const match = /^Bearer[ ]+(.+)$/i.exec(c.req.header("authorization") ?? "");
    if (!match || !sameSecret(match[1]!.trim(), token)) {
      return c.json({ error: "Unauthorized" }, 401, { "WWW-Authenticate": "Bearer" });
    }
    await next();
  };
}

/** Check a value against a schema, reporting the first few problems in plain words. */
export function validate<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const problems = parsed.error.issues
    .slice(0, 5)
    .map((issue) => (issue.path.length ? `${issue.path.join(".")}: ${issue.message}` : issue.message));
  throw badRequest(problems.join("; "));
}

export async function readBody<T extends z.ZodType>(c: Context, schema: T): Promise<z.output<T>> {
  let body: unknown;
  try {
    body = JSON.parse(await c.req.text());
  } catch {
    throw badRequest("The body must be JSON");
  }
  return validate(schema, body);
}
