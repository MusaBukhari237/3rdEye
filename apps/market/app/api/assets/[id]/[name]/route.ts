import { image } from "../../../../../src/market";

export const runtime = "nodejs";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string; name: string }> }) {
  const { id, name } = await params;
  const asset = image(id, name);
  if (!asset) return new Response("Picture not found.", { status: 404 });
  return new Response(new Uint8Array(asset.bytes), { headers: {
    "content-type": asset.mime, "content-length": String(asset.bytes.length), "cache-control": "public, max-age=300",
    "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox",
  } });
}
