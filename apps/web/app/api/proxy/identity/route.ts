export function GET() {
  return Response.json({ app: "3rdEye" }, { headers: { "cache-control": "no-store" } });
}
