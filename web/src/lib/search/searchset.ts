import { db } from "@/lib/db";
import { cacheGet, cacheSet, singleflight } from "@/lib/redis";
import { CanonicalQuery } from "./canonical";
import { bboxForHash, centerOf } from "@/lib/geo/geohash";
import { registerKeyTags } from "../cache/tags";

type StaticFilter = {
  amenities?: string[];         // amenity codes required (all)
  propertyType?: string[];      // allowed types
  stars?: string;               // e.g. "4+"
  priceMin?: number;            // (not applied here; volatile)
  priceMax?: number;            // (not applied here; volatile)
  [k: string]: unknown;
};

function filtersHash(filters: Record<string, string>) {
  // compact hash string in the key
  return Object.entries(filters)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join("|")
    .slice(0, 64);
}

function tileKey(gh: string, week: string, guestBucket: string, filters: Record<string, string>) {
  return `r:tile:v1:${gh}:${week}:${guestBucket}:${filtersHash(filters)}`;
}

/** Simple, stable relevance score: distance to dest center */
function stableScore(item: {
  latitude: number;
  longitude: number;
  center: [number, number];
}) {
  const [clat, clon] = item.center;
  const dLat = item.latitude - clat;
  const dLon = item.longitude - clon;
  const dist2 = dLat * dLat + dLon * dLon; // rough degrees^2
  return dist2;
}

/** Apply static filters in memory */
function applyStaticFilters<T extends { propertyType: string; listingAmenities: { amenity: { code: string } }[] }>(
  rows: T[],
  f: StaticFilter
) {
  let out = rows;
  if (f.propertyType?.length) {
    const set = new Set(f.propertyType);
    out = out.filter((r) => set.has(r.propertyType));
  }
  if (f.amenities?.length) {
    const need = new Set(f.amenities);
    out = out.filter((r) => {
      const have = new Set(r.listingAmenities.map((a) => a.amenity.code));
      for (const a of need) if (!have.has(a)) return false;
      return true;
    });
  }
  // stars filter removed - reviewRating not available in schema
  return out;
}

/** Build one tile set from PG (if cache miss) */
async function computeTileSet(gh: string, week: string, q: CanonicalQuery): Promise<string[]> {
  const bbox = bboxForHash(gh);
  const [minLat, minLon, maxLat, maxLon] = bbox;
  const center = centerOf(q.dest.bbox);

  // Pull candidates inside bbox (status ACTIVE)
  const rows = await db.listing.findMany({
    where: {
      status: "ACTIVE",
      latitude: { gte: minLat, lte: maxLat },
      longitude: { gte: minLon, lte: maxLon },
    },
    select: {
      id: true,
      latitude: true,
      longitude: true,
      propertyType: true,
      listingAmenities: { select: { amenity: { select: { code: true } } } },
    },
    take: 2000, // safety cap
  });

  // Apply static filters (amenities/propertyType/stars)
  const filtered = applyStaticFilters(rows, {
    amenities: q.filters.amenities?.split(","),
    propertyType: q.filters.propertyType?.split(","),
    stars: q.filters.stars,
  });

  // Score & order
  const scored = filtered
    .map((r) => ({ ...r, center, _score: stableScore({ ...r, center }) }))
    .sort((a, b) => a._score - b._score);

  // Return ordered IDs (cap to reasonable N for union)
  return scored.slice(0, 1000).map((x) => x.id);
}

/** Fetch or compute tile set (with Redis, TTL 30m, negative cache 60s) */
async function getTileSet(gh: string, week: string, q: CanonicalQuery): Promise<string[]> {
  const key = tileKey(gh, week, q.guestBucket, q.filters);
  const cached = await cacheGet<string[]>(key);
  if (cached?.payload) return cached.payload;

  // singleflight compute
  return singleflight(key, async () => {
    const ids = await computeTileSet(gh, week, q);
    if (ids.length === 0) {
      await cacheSet(key, [], 60); // short neg-cache
      return [];
    }
    await cacheSet(key, ids, 30 * 60);
    await registerKeyTags(key, [`tile:${gh}`]); // 30 minutes
    return ids;
  });
}

/** Stable union: keep first occurrence order, dedupe across tiles */
function stableUnion(arrays: string[][]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const arr of arrays) {
    for (const id of arr) {
      if (!seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
  }
  return out;
}

export async function buildSearchSet(
  tiles: string[],
  q: CanonicalQuery
): Promise<{ orderedIds: string[]; tileCount: number }> {
  // We include all week buckets; often it’s one week
  const weeks = q.weekBuckets.length ? q.weekBuckets : ["NA"];
  const tileArrays: string[][] = [];

  for (const week of weeks) {
    for (const gh of tiles) {
      const ids = await getTileSet(gh, week, q);
      tileArrays.push(ids);
    }
  }

  const orderedIds = stableUnion(tileArrays); // stable relevance
  return { orderedIds, tileCount: tiles.length };
}
