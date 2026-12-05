import { type NextRequest, NextResponse } from "next/server";
import { isAppOAuthReturn, isPublicPath, SESSION_COOKIE, verifySessionToken } from "@/lib/session";
import { secureCookie, standaloneMode } from "@/app/api/proxy/request-security";

function redirectTo(request: NextRequest, path: string) {
  const base = standaloneMode()
    ? `${secureCookie(request.headers) ? "https" : "http"}://${request.headers.get("host")}`
    : request.url;
  return NextResponse.redirect(new URL(path, base), { headers: { "cache-control": "no-store" } });
}

export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (standaloneMode()) {
    const needsSetup = request.headers.get("x-thirdeye-setup") === "required";
    if (pathname === "/setup") return needsSetup ? NextResponse.next() : redirectTo(request, "/");
    if (needsSetup && (pathname === "/login" || !isPublicPath(pathname))) {
      if (pathname.startsWith("/api/")) {
        return NextResponse.json({ error: "Setup required" }, { status: 403 });
      }
      return redirectTo(request, "/setup");
    }
  }
  if (isPublicPath(pathname) || isAppOAuthReturn(request.method, pathname)) return NextResponse.next();
  if (await verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Not logged in" }, { status: 401 });
  }
  return redirectTo(request, pathname === "/" ? "/login" : `/login?${new URLSearchParams({ next: pathname + search })}`);
}

export const config = {
  // Build assets are public; everything else goes through the check above.
  matcher: ["/((?!_next/static|_next/image|_next/webpack-hmr).*)"],
};
