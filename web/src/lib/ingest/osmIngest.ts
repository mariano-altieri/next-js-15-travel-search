import { db } from "@/lib/db";
import ngeo from "ngeohash";
import { fetchOSMHotels, OSMHotel } from "@/providers/osm";
import { providerCacheGet, providerCacheSet } from "@/lib/cache/providerCache";

function cacheKey(bbox: [number, number, number, number]) {
  return `prov:osm:${bbox.map(n => n.toFixed(3)).join(",")}`;
}

export async function ingestOSMForBBox(
  bbox: [number, number, number, number],
  cityHint?: { city?: string | null; countryCode?: string | null }
) {
  // 1) Provider fetch (cached 24h)
  const ck = cacheKey(bbox);
  let hotels = await providerCacheGet<OSMHotel[]>(ck);
  console.log(`[ingest] fetch OSM (maybe cached) bbox=${bbox.map(n=>n.toFixed(3)).join(",")}`);
if (!hotels) console.log("[ingest] provider cache MISS");
else console.log(`[ingest] provider cache HIT items=${hotels.length}`);
  if (!hotels) {
    hotels = await fetchOSMHotels(bbox);
    await providerCacheSet(ck, hotels, 24 * 3600);
  }

  // 2) Ensure Provider exists
  const provider = await db.provider.upsert({
    where: { name: "OSM" },
    create: { name: "OSM", type: "GEO_SEED", baseUrl: "https://www.openstreetmap.org" },
    update: {},
    select: { id: true },
  });

  let created = 0, linked = 0;

  for (const h of hotels) {
    const gh = ngeo.encode(h.latitude, h.longitude, 9);

    const existing = await db.listing.findFirst({
      where: {
        name: h.name,
        geohash: { startsWith: gh.slice(0, 6) },
      },
      select: { id: true },
    });

    const cityName = cityHint?.city ?? null;
    const cc = cityHint?.countryCode ? cityHint.countryCode.toUpperCase() : null;

    const listingId = existing
      ? existing.id
      : (
          await db.listing.create({
            data: {
              slug: `osm-${gh}-${Math.random().toString(36).slice(2, 7)}`,
              name: h.name,
              status: "ACTIVE",
              propertyType: "HOTEL",
              latitude: h.latitude,
              longitude: h.longitude,
              geohash: gh,
              city: cityName,
              countryCode: cc,
              reviewRating: h.stars ?? null,
              confidenceScore: 0.3,
              stalenessScore: 0.5,
            },
            select: { id: true },
          })
        ).id;

    await db.externalMapping.upsert({
      where: { providerId_externalId: { providerId: provider.id, externalId: h.externalId } },
      create: {
        providerId: provider.id,
        listingId,
        externalId: h.externalId,
        confidence: 0.7,
        notes: h.website ?? undefined,
      },
      update: { listingId },
    });

    console.log(`[ingest] upsert summary created=${created} linked=${linked} total=${hotels.length}`);

    if (existing) linked++; else created++;
  }

  return { created, linked, total: hotels.length };
}
