// Files of tools. The address itself is signed (docs/TOOLS.md), so the sandboxed frame needs no login.
import { forward } from "@/lib/proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> | Response {
  const apiUrl = process.env.API_URL;
  if (!apiUrl) return new Response("Not found", { status: 404 });
  return forward(request, apiUrl, null, new URL(request.url).pathname);
}
export { GET as HEAD };
