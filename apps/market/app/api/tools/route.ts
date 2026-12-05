import { list, origin } from "../../../src/market";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return Response.json(list(origin(request)), { headers: { "cache-control": "public, max-age=60", "access-control-allow-origin": "*" } });
}
