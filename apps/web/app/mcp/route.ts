// Other AI apps reach 3rdEye here with the MCP token from Settings. The API checks it.
import { forward } from "@/lib/proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function handle(request: Request): Promise<Response> | Response {
  const apiUrl = process.env.API_URL;
  if (!apiUrl) return Response.json({ error: "API_URL is not set" }, { status: 503 });
  return forward(request, apiUrl, null, "/mcp");
}
export { handle as DELETE, handle as GET, handle as POST };
