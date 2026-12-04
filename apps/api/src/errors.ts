import type { ContentfulStatusCode } from "hono/utils/http-status";

/** An error whose message is safe to show to the API client. */
export class HttpError extends Error {
  readonly status: ContentfulStatusCode;

  constructor(status: ContentfulStatusCode, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

export const badRequest = (message: string) => new HttpError(400, message);
export const notFound = (what: string) => new HttpError(404, `${what} not found`);

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
