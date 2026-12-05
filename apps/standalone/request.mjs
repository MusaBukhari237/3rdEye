import { isIP } from "node:net";
import { request as upstreamRequest } from "node:http";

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

export function directApiPath(target) {
  const pathname = target.split("?", 1)[0];
  if (pathname === "/mcp") return true;
  // Inspect decoded segments before sending an unauthenticated request to the private API.
  return pathname.startsWith("/t/") && pathname.slice(3).split("/").every((segment) => {
    try {
      const decoded = decodeURIComponent(segment);
      return ![".", ".."].includes(decoded) && !/[/\\%\p{Cc}]/u.test(decoded);
    } catch {
      return false;
    }
  });
}

export function passThrough(incoming, outgoing, apiPort) {
  const headers = { ...incoming.headers };
  const connectionHeaders = String(headers.connection ?? "").toLowerCase().split(",").map((name) => name.trim());
  for (const name of [...connectionHeaders, "host", "cookie", "connection", "upgrade", "keep-alive", "proxy-authorization", "transfer-encoding", "te", "trailer", "expect"]) {
    delete headers[name];
  }
  const upstream = upstreamRequest({
    hostname: "127.0.0.1", port: apiPort, method: incoming.method, path: incoming.url, headers,
  }, (response) => {
    const headers = { ...response.headers };
    for (const name of ["connection", "keep-alive", "transfer-encoding", "set-cookie"]) delete headers[name];
    if (String(headers["content-type"]).includes("text/event-stream")) {
      headers["cache-control"] = "no-cache, no-transform";
      headers["x-accel-buffering"] = "no";
    }
    outgoing.writeHead(response.statusCode ?? 502, headers);
    response.on("error", () => outgoing.destroy());
    response.pipe(outgoing);
  });
  upstream.on("error", () => {
    if (outgoing.destroyed) return;
    if (outgoing.headersSent) outgoing.destroy();
    else outgoing.writeHead(502).end("Can't reach the server");
  });
  outgoing.on("close", () => upstream.destroy());
  incoming.pipe(upstream);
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
