import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { handleMock } from "@/lib/mock";
import { forward } from "@/lib/proxy";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/session";
import { sameOriginRequest } from "../request-security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Long enough for chat event streams and for OAuth "auto" sign-in; the browser reconnects after.
export const maxDuration = 300;

async function handle(request: NextRequest): Promise<Response> {
  const jar = await cookies();
  if (!(await verifySessionToken(jar.get(SESSION_COOKIE)?.value))) {
    return Response.json({ error: "Not logged in" }, { status: 401 });
  }

  // Browsers label cross-site requests; refuse any that would change data.
  if (request.method !== "GET" && request.method !== "HEAD" && !sameOriginRequest(request.headers)) {
    return Response.json({ error: "Cross-site request refused" }, { status: 403 });
  }

  const path = request.nextUrl.pathname.replace(/^\/api\/proxy\/?/, "");
  const apiUrl = process.env.API_URL;
  if (!apiUrl) {
    // The in-memory mock is for local development only, so a misconfigured deploy never pretends to save.
    if (process.env.NODE_ENV === "production") {
      return Response.json({ error: "API_URL is not set" }, { status: 503 });
    }
    return handleMock(request, path);
  }

  const token = process.env.API_TOKEN;
  if (!token) return Response.json({ error: "API_TOKEN is not set" }, { status: 503 });
  return forward(request, apiUrl, token, path);
}

export { handle as DELETE, handle as GET, handle as HEAD, handle as OPTIONS, handle as PATCH, handle as POST, handle as PUT };
