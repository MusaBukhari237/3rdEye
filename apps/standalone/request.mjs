import { isIP } from "node:net";

const hostPattern = /^(?:[a-z0-9.-]+|\[[0-9a-f:.]+\])(?::\d{1,5})?$/i;

export function normalizedIp(address) {
  return address?.replace(/^::ffff:(?=\d+\.)/i, "") ?? "";
}

export function loopback(address) {
  const ip = normalizedIp(address);
  return ip === "::1" || (isIP(ip) === 4 && ip.startsWith("127."));
}

export function publicOrigin(value) {
  if (!value) return null;
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.href !== url.origin + "/") {
    throw new Error("PUBLIC_ORIGIN must be a full origin such as https://eye.example.com");
  }
  return url;
}

export function requestBoundary(request, { origin, trustedProxies, desktop }, needsSetup) {
  const headers = request.headers;
  const peer = normalizedIp(request.socket.remoteAddress);
  const trusted = trustedProxies.has(peer);
  const protocol = trusted && headers["x-forwarded-proto"] === "https" ? "https" : "http";
  const source = trusted && typeof headers["x-forwarded-for"] === "string"
    ? normalizedIp(headers["x-forwarded-for"].split(",").at(-1)?.trim())
    : peer;
  const host = headers.host;
  if (typeof host !== "string" || !hostPattern.test(host) ||
      !request.url?.startsWith("/") || /^\/[\/\\]/.test(request.url)) return false;
  let site;
  try {
    site = new URL(`${protocol}://${host}`);
  } catch {
    return false;
  }
  const hostname = site.hostname.replace(/^\[|\]$/g, "");
  const localHost = hostname === "localhost" || loopback(hostname);
  // A literal address cannot rebind. DNS names must match the configured public origin.
  const accepted = localHost || isIP(hostname) !== 0;
  if (desktop ? !localHost || !loopback(peer) : !accepted && site.origin !== origin?.origin) return false;

  for (const key of Object.keys(headers)) {
    if (key.startsWith("x-forwarded-") || key.startsWith("x-thirdeye-") || key === "forwarded" || key === "x-real-ip") delete headers[key];
  }
  headers["x-forwarded-host"] = host;
  headers["x-forwarded-proto"] = protocol;
  headers["x-thirdeye-protocol"] = protocol;
  headers["x-thirdeye-client"] = isIP(source) ? source : peer;
  headers["x-thirdeye-setup"] = needsSetup ? "required" : "complete";
  return true;
}
