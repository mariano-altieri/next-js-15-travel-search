import { db } from "@/lib/db";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const city = url.searchParams.get("city") ?? undefined;

  const listings = await db.listing.findMany({
    where: { city },
    include: { listingAmenities: { include: { amenity: true } } },
    orderBy: { name: "asc" },
    take: 50,
  });

  return Response.json(
    listings.map(l => ({
      id: l.id,
      name: l.name,
      city: l.city,
      countryCode: l.countryCode,
      amenities: l.listingAmenities.map(a => a.amenity.code),
      lat: l.latitude,
      lon: l.longitude,
    }))
  );
}
