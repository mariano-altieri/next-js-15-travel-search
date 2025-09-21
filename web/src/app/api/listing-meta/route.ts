export const runtime = "nodejs";
import { db } from "@/lib/db";
import { orderById } from "@/lib/util/order";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const ids = (url.searchParams.get("ids") ?? "").split(",").filter(Boolean);
  if (!ids.length) return new Response("ids required", { status: 400 });

  // Pull only what you need for cards (keep it small for speed)
  const rows = await db.listing.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      name: true,
      city: true,
      countryCode: true,
      propertyType: true,
      reviewRating: true,
      media: { select: { url: true, sortOrder: true }, take: 1, orderBy: { sortOrder: "asc" } },
      listingAmenities: { select: { amenity: { select: { code: true, name: true } } } },
    },
  });

  const ordered = orderById(rows, ids).map((l) => ({
    id: l.id,
    name: l.name,
    location: [l.city, l.countryCode].filter(Boolean).join(", "),
    propertyType: l.propertyType,
    rating: l.reviewRating ?? null,
    photo: l.media[0]?.url ?? null,
    amenities: l.listingAmenities.map((a) => a.amenity.code),
  }));

  const payload = { ok: true, count: ordered.length, items: ordered };
  const headers = new Headers();
  headers.set("Cache-Control", "public, s-maxage=86400, stale-while-revalidate=86400");
  headers.set("Surrogate-Key", ordered.map(x => `hotel:${x.id}`).join(" "));
  return new Response(JSON.stringify(payload), { status: 200, headers });

  // Publicly cacheable if you later add an edge/CDN in front
  // return Response.json({ ok: true, count: ordered.length, items: ordered });
}
