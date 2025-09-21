import { RawQuery } from "./schema";
import { weekBuckets } from "@/lib/geo/isoWeek";
import { shortHash } from "./hash";
import { getCity } from "@/lib/geo/cities";

export type CanonicalDest =
  | { kind: "city"; slug: string; center: [number, number]; bbox: [number, number, number, number]; regionTag?: string }
  | { kind: "bbox"; center: [number, number]; bbox: [number, number, number, number] }
  | { kind: "point"; center: [number, number]; bbox: [number, number, number, number] };

/** Round numbers to fixed decimals for stable fingerprints (and privacy) */
function r(n: number, decimals = 3) {
  const p = 10 ** decimals;
  return Math.round(n * p) / p;
}

function parseDates(dates: string): { from: Date; to: Date } {
  const [a, b] = dates.split("..");
  const from = new Date(`${a}T00:00:00.000Z`);
  const to = new Date(`${b}T00:00:00.000Z`);
  if (isNaN(from.getTime()) || isNaN(to.getTime()) || to < from) {
    throw new Error("Invalid dates");
  }
  return { from, to };
}

function bucketGuests(n?: number): "1" | "2" | "3-4" | "5plus" {
  if (!n || n <= 1) return "1";
  if (n === 2) return "2";
  if (n <= 4) return "3-4";
  return "5plus";
}

function canonicalizeFilters(f?: Record<string, unknown>): Record<string, string> {
  if (!f) return {};
  const out: Record<string, string> = {};

  const arr = (x: unknown) => (Array.isArray(x) ? [...new Set(x as string[])].sort() : undefined);
  const bucket = (n: number) => String(Math.round(n / 25) * 25);

  const amenities = arr(f["amenities"]);
  if (amenities?.length) out.amenities = amenities.join(",");

  const propertyType = arr(f["propertyType"]);
  if (propertyType?.length) out.propertyType = propertyType.join(",");

  if (typeof f["stars"] === "string") out.stars = f["stars"] as string;

  if (typeof f["priceMin"] === "number") out.priceMin = bucket(f["priceMin"] as number);
  if (typeof f["priceMax"] === "number") out.priceMax = bucket(f["priceMax"] as number);

  // keep additional boolean flags (true only)
  for (const [k, v] of Object.entries(f)) {
    if (["amenities", "propertyType", "stars", "priceMin", "priceMax"].includes(k)) continue;
    if (typeof v === "boolean" && v) out[k.toLowerCase()] = "1";
  }
  return out;
}

function canonicalizeSort(s?: string): "relevance" | "price_asc" | "price_desc" | "rating_desc" | "distance_asc" {
  const allowed = new Set(["relevance", "price_asc", "price_desc", "rating_desc", "distance_asc"]);
  const val = (s || "relevance").toLowerCase();
  return (allowed.has(val) ? val : "relevance") as "relevance" | "price_asc" | "price_desc" | "rating_desc" | "distance_asc";
}

/** Minimal dest resolver; plug your own city DB later. */
function normalizeDestination(raw: string): CanonicalDest {
  if (raw.startsWith("city:")) {
    const slug = raw.slice(5).toLowerCase();
    const city = getCity(slug);
    if (city) {
      return {
        kind: "city",
        slug,
        center: city.center,
        bbox: city.bbox,
        regionTag: city.regionTag,
      };
    }
    // fall through to a placeholder; search route will try DB-derived bbox
    return { kind: "city", slug, center: [0, 0], bbox: [-0.25, -0.25, 0.25, 0.25], regionTag: slug.split("-")[0].toUpperCase() };
  }
  if (raw.startsWith("bbox:")) {
    const [minLat, minLon, maxLat, maxLon] = raw
      .slice(5)
      .split(",")
      .map((s) => parseFloat(s.trim())) as [number, number, number, number];
    const center: [number, number] = [r((minLat + maxLat) / 2), r((minLon + maxLon) / 2)];
    return { kind: "bbox", center, bbox: [r(minLat), r(minLon), r(maxLat), r(maxLon)] };
  }
  if (raw.startsWith("ll:")) {
    const [lat, lon] = raw
      .slice(3)
      .split(",")
      .map((s) => parseFloat(s.trim())) as [number, number];
    // Derive a ~40km square bbox around point (~0.36° lat ~ 40km; lon scales by cos(lat))
    const latDelta = 0.36;
    const lonDelta = 0.36 * Math.cos((lat * Math.PI) / 180);
    const bbox: [number, number, number, number] = [lat - latDelta, lon - lonDelta, lat + latDelta, lon + lonDelta].map(
      (n) => r(n),
    ) as [number, number, number, number];
    return { kind: "point", center: [r(lat), r(lon)], bbox };
  }
  throw new Error("dest must start with city:, bbox:, or ll:");
}

export type CanonicalQuery = {
  dest: CanonicalDest;
  weekBuckets: string[];
  guestBucket: "1" | "2" | "3-4" | "5plus";
  filters: Record<string, string>;
  sort: "relevance" | "price_asc" | "price_desc" | "rating_desc" | "distance_asc";
  fingerprint: string;
  cohortKey: string;
};

export function makeCanonicalQuery(raw: RawQuery): CanonicalQuery {
  const dest = normalizeDestination(raw.dest);
  const { from, to } = parseDates(raw.dates);
  const weeks = weekBuckets(from, to);
  const guestBucket = bucketGuests(raw.guests);
  const filters = canonicalizeFilters(raw.filters);
  const sort = canonicalizeSort(raw.sort);

  const bbox = dest.bbox.map((n) => r(n)) as [number, number, number, number];
  const filtersEntries = Object.entries(filters).sort(([a], [b]) => a.localeCompare(b));
  const filtersStr = filtersEntries.map(([k, v]) => `${k}=${v}`).join("|");

  const fp = [
    `dest=${dest.kind}:${dest.kind === "city" ? (dest as { slug: string }).slug : ""};bbox=${bbox.join(",")}`,
    `weeks=${weeks.join(",")}`,
    `guests=${guestBucket}`,
    `filters=${filtersStr}`,
    `sort=${sort}`,
  ].join("\n");

  const humanPrefix =
    dest.kind === "city" ? (dest as { slug: string }).slug.split("-")[0] : dest.kind === "point" ? "pt" : "bbox";
  const cohortKey = `${humanPrefix}-${shortHash(fp)}`; // e.g., "miami-9F32A1B0C4D2"

  return { dest: { ...dest, bbox }, weekBuckets: weeks, guestBucket, filters, sort, fingerprint: fp, cohortKey };
}
