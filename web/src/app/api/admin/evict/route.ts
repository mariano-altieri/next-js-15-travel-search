export const runtime = "nodejs";

import { evictByTags } from "@/lib/cache/tags";

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (!body || !body.hotelId) {
    return new Response("hotelId required", { status: 400 });
  }
  const hotelId = String(body.hotelId);

  // Evict all volatile keys tied to this hotel (availability, price, etc.)
  const removed = await evictByTags([`hotel:${hotelId}`]);

  return Response.json({ ok: true, removed });
}
