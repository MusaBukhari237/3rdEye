// Signed session cookie. Runs in both the Edge middleware and Node route handlers.
// Subpath imports keep unused (Node-only) parts of jose out of the Edge bundle.
import { SignJWT } from "jose/jwt/sign";
import { jwtVerify } from "jose/jwt/verify";

export const SESSION_COOKIE = "thirdeye_session";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30 days
export const MIN_SECRET_LENGTH = 32;

function secretKey(): Uint8Array | null {
  const secret = process.env.SESSION_SECRET;
  if (process.env.NODE_ENV === "production") {
    return secret && secret.length >= MIN_SECRET_LENGTH ? new TextEncoder().encode(secret) : null;
  }
  // Local dev only; production without a real secret fails closed above.
  return new TextEncoder().encode(secret || "local-development-session-key-only");
}

export async function createSessionToken(): Promise<string> {
  const key = secretKey();
  if (!key) throw new Error(`SESSION_SECRET must be set and at least ${MIN_SECRET_LENGTH} characters`);
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject("me")
    .setIssuedAt()
    .setExpirationTime(`${SESSION_MAX_AGE}s`)
    .sign(key);
}

export async function verifySessionToken(token: string | undefined): Promise<boolean> {
  const key = secretKey();
  if (!token || !key) return false;
  try {
    await jwtVerify(token, key, { algorithms: ["HS256"], subject: "me" });
    return true;
  } catch {
    return false;
  }
}

/** Only same-site relative paths are allowed as the page to return to after login. */
export function safeNextPath(next: unknown): string {
  if (typeof next !== "string" || !next.startsWith("/") || next.startsWith("//") || /[\\\u0000-\u001f]/.test(next)) {
    return "/";
  }
  return /^\/(login|setup)(?:[/?#]|$)/.test(next) ? "/" : next;
}

const PUBLIC_PATHS = new Set([
  "/login",
  "/api/proxy/identity",
  "/manifest.webmanifest",
  "/sw.js",
  "/favicon.ico",
  "/icon.svg",
  "/icon-light.svg",
  "/mark.svg",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",
  "/apple-touch-icon.png",
]);

export function isPublicPath(pathname: string): boolean {
  // Wallpapers, illustrations and app logos hold nothing private. The login page and tools show them.
  // Tool files and MCP check their own token.
  return PUBLIC_PATHS.has(pathname) || pathname.startsWith("/t/") || pathname === "/mcp" || /^\/(wall|art|logos)\/[\w/-]+\.(webp|svg)$/.test(pathname);
}

// The provider may open a different browser. The API validates and consumes OAuth state.
export function isAppOAuthReturn(method: string, pathname: string): boolean {
  return method === "GET" && pathname === "/api/proxy/apps/return";
}
