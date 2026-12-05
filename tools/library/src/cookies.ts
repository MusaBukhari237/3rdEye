import { createHash } from "node:crypto";

type Cookie = { host: string; subdomains: boolean; path: string; expires: number; name: string; value: string };
const names = new Set(["instagram.com", "youtube.com", "tiktok.com", "x.com", "facebook.com", "linkedin.com", "threads.com", "vimeo.com", "loom.com"]);
export const cookieSites = [...names];
export const sessionKey = (site: string) => "session:" + site;
export const incidentKey = (site: string) => "session-issue:" + site;
export const fingerprint = (value: string) => createHash("sha256").update(value).digest("hex");

export function cookieSite(url: URL): string | undefined {
  return cookieSites.find((site) => url.hostname === site || url.hostname.endsWith("." + site));
}

export function parseCookies(raw: unknown, site: unknown, now = Date.now()): Cookie[] {
  if (typeof site !== "string" || !names.has(site) || typeof raw !== "string" || raw.length > 100_000 ||
      !/^# Netscape HTTP Cookie File\b/.test(raw.trimStart())) {
    throw new Error("Choose a site and paste a Netscape cookies.txt export for it.");
  }
  const cookies: Cookie[] = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.replace(/^#HttpOnly_/, "");
    if (!line || line.startsWith("#")) continue;
    const [domain, all, path, secure, expiry, name, value, ...extra] = line.split("\t");
    const host = domain?.replace(/^\./, "").toLowerCase();
    if (!host ||
        (host !== site && !host.endsWith("." + site)) || !/^[a-z0-9.-]+$/.test(host)) continue;
    if (!path?.startsWith("/") || /[\x00-\x20\x7f]/.test(path) || !name || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) ||
        value === undefined || !/^[\x21-\x3a\x3c-\x7e]*$/.test(value) || extra.length ||
        !expiry || !/^\d{1,12}$/.test(expiry) || !["TRUE", "FALSE"].includes(all!) || !["TRUE", "FALSE"].includes(secure!)) continue;
    const expires = Number(expiry);
    if (expires && expires * 1000 <= now) continue;
    cookies.push({ host, subdomains: all === "TRUE", path, expires, name, value });
  }
  if (!cookies.length) throw new Error("The export has no current cookies for this site. Export a fresh file.");
  if (cookies.length > 150) throw new Error("Export cookies for this site only.");
  return cookies;
}

export function cookieHeader(cookies: Cookie[], url: URL, now = Date.now()): string {
  if (url.protocol !== "https:") return "";
  return cookies.filter((cookie) =>
    (!cookie.expires || cookie.expires * 1000 > now) &&
    (url.hostname === cookie.host || cookie.subdomains && url.hostname.endsWith("." + cookie.host)) &&
    (url.pathname === cookie.path || url.pathname.startsWith(cookie.path.endsWith("/") ? cookie.path : cookie.path + "/")),
  ).sort((a, b) => b.path.length - a.path.length).map(({ name, value }) => name + "=" + value).join("; ").slice(0, 8_192);
}

