// Forwards requests to the API. /api/proxy/<path> adds the token on the server; /t and /mcp carry their own.

const REQUEST_HEADERS = ["content-type", "accept", "last-event-id", "range", "if-none-match"];
const RESPONSE_HEADERS = [
  "content-type", "content-disposition", "cache-control", "content-range", "accept-ranges", "content-length", "etag",
  "x-content-type-options", "content-security-policy", "access-control-allow-origin", "www-authenticate", "allow",
];

export function targetUrl(apiUrl: string, path: string, search: string): string {
  return `${apiUrl.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}${search}`;
}

function failure(status: number, error: string): Response {
  return Response.json({ error }, { status });
}

export async function forward(request: Request, apiUrl: string, token: string | null, path: string, origin?: string): Promise<Response> {
  const authorization = token === null ? request.headers.get("authorization") : `Bearer ${token}`;
  const headers = new Headers(authorization ? { authorization } : {});
  for (const name of REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }

  // Where the owner opened 3rdEye. Signing in to an app comes back here.
  if (origin) headers.set("x-thirdeye-public-origin", origin);

  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  let upstream: Response;
  try {
    upstream = await fetch(targetUrl(apiUrl, path, new URL(request.url).search), {
      method: request.method,
      headers,
      // Streamed, so a long recording isn't held in memory here.
      ...(hasBody && request.body ? { body: request.body, duplex: "half" } : {}),
      cache: "no-store",
      redirect: "manual",
      // Closing the browser connection also closes the upstream stream.
      signal: request.signal,
    } as RequestInit);
  } catch {
    return failure(502, "Can't reach the server");
  }

  // A 401 from the API means a wrong API_TOKEN, not an expired login.
  if (upstream.status === 401 && token !== null) return failure(502, "The server rejected API_TOKEN");

  const responseHeaders = new Headers();
  for (const name of RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) responseHeaders.set(name, value);
  }
  if (upstream.headers.get("content-type")?.includes("text/event-stream")) {
    // no-transform stops compression, which would buffer the stream.
    responseHeaders.set("cache-control", "no-cache, no-transform");
    responseHeaders.set("x-accel-buffering", "no");
  }

  const empty = upstream.status === 204 || upstream.status === 205 || upstream.status === 304;
  return new Response(empty ? null : upstream.body, { status: upstream.status, headers: responseHeaders });
}
