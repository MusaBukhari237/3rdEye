// Request metadata for standalone is supplied by its HTTP listener after header validation.
type HeaderReader = Pick<Headers, "get">;

export function standaloneMode() {
  return process.env.THIRDEYE_STANDALONE === "1";
}

export function secureCookie(headers: HeaderReader): boolean {
  return standaloneMode()
    ? headers.get("x-thirdeye-protocol") === "https"
    : process.env.NODE_ENV === "production";
}

export function clientAddress(headers: HeaderReader): string {
  if (standaloneMode()) return headers.get("x-thirdeye-client") ?? "local";
  // Vercel sets this at ingress. Outside Vercel, use one bucket unless a standalone listener supplies the peer.
  if (process.env.VERCEL === "1") return headers.get("x-vercel-forwarded-for") ?? "vercel";
  return "local";
}

export function sameOriginRequest(headers: HeaderReader): boolean {
  const site = headers.get("sec-fetch-site");
  if (site === "cross-site" || site === "same-site") return false;
  const origin = headers.get("origin");
  if (!origin) return true;
  try {
    const expected = `${secureCookie(headers) ? "https" : "http"}://${headers.get("host")}`;
    return new URL(origin).origin === new URL(expected).origin;
  } catch {
    return false;
  }
}
