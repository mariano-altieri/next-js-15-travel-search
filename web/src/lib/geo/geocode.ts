import { providerCacheGet, providerCacheSet } from "@/lib/cache/providerCache";

type BBox = [number, number, number, number]; // [minLat, minLon, maxLat, maxLon]
type GeoResult = { center: [number, number]; bbox: BBox; display?: string };

const NOMINATIM = "https://nominatim.openstreetmap.org/search";

/** "buenos-aires-ar" -> "buenos aires, ar" */
function normSlug(slug: string) {
  const parts = slug.toLowerCase().split("-");
  if (parts.length >= 2) {
    const cc = parts.pop();
    return `${parts.join(" ")}, ${cc}`;
  }
  return slug.replace(/-/g, " ");
}

function isFiniteNum(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n);
}
function isReasonableLat(n: number) { return n >= -90 && n <= 90; }
function isReasonableLon(n: number) { return n >= -180 && n <= 180; }

function mkBox(minLat: number, minLon: number, maxLat: number, maxLon: number): BBox {
  return [Math.min(minLat, maxLat), Math.min(minLon, maxLon), Math.max(minLat, maxLat), Math.max(minLon, maxLon)];
}
function padBBox(b: BBox, pct = 0.15): BBox {
  const dLat = (b[2] - b[0]) * pct || 0.1;
  const dLon = (b[3] - b[1]) * pct || 0.1;
  return [b[0] - dLat, b[1] - dLon, b[2] + dLat, b[3] + dLon];
}
function validBBox(b?: BBox) {
  return !!b && isFiniteNum(b[0]) && isFiniteNum(b[1]) && isFiniteNum(b[2]) && isFiniteNum(b[3])
    && isReasonableLat(b[0]) && isReasonableLat(b[2]) && isReasonableLon(b[1]) && isReasonableLon(b[3])
    && b[0] < b[2] && b[1] < b[3];
}

export async function geocodeCitySlug(slug: string): Promise<GeoResult | null> {
  const key = `prov:nominatim:${slug}`;
  const cached = await providerCacheGet<GeoResult>(key);
  if (cached && validBBox(cached.bbox)) return cached;

  const q = normSlug(slug);
  const url = `${NOMINATIM}?format=json&limit=1&addressdetails=1&q=${encodeURIComponent(q)}`;
  const r = await fetch(url, { headers: { "User-Agent": "hotel-poc/0.1 (contact: you@example.com)" } });
  if (!r.ok) return null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const arr = (await r.json().catch(() => [])) as any[];
  if (!arr?.length) { await providerCacheSet(key, null, 60); return null; }

  const it = arr[0];

  // Nominatim docs: boundingbox is [south, north, west, east] (strings). But we’ve seen variants in the wild,
  // so we try multiple permutations and pick the first valid one with non-zero span.
  const raw = it.boundingbox ?? [];
  const nums = raw.map((s: string) => parseFloat(s));

  const candidates: BBox[] = [];
  if (nums.length === 4) {
    const [a, b, c, d] = nums;
    // Common ordering
    candidates.push(mkBox(a, c, b, d)); // [S,N,W,E] -> [minLat,minLon,maxLat,maxLon]
    // Some responses are [W,S,E,N]
    candidates.push(mkBox(b, a, d, c));
    // Defensive: assume already [minLat,minLon,maxLat,maxLon]
    candidates.push(mkBox(a, b, c, d));
  }

  // pick the first valid candidate
  let bbox: BBox | undefined = candidates.find(validBBox);

  // Fallback: circle around center if needed
  const center: [number, number] = [parseFloat(it.lat), parseFloat(it.lon)];
  if (!bbox) {
    // ~10km box around center (in degrees ~0.1 for mid-lats)
    const d = 0.1;
    bbox = mkBox(center[0] - d, center[1] - d, center[0] + d, center[1] + d);
  }

  // Gentle padding
  bbox = padBBox(bbox, 0.15);

  // Final sanity check
  if (!validBBox(bbox)) {
    console.warn("[geocode] invalid final bbox for", slug, "raw:", raw, "center:", center);
    await providerCacheSet(key, null, 60);
    return null;
  }

  const res: GeoResult = { center, bbox, display: it.display_name };
  console.log(`[geocode] ${slug} bbox=${bbox.map(n => n.toFixed(6)).join(",")} center=${center.map(n => n.toFixed(6)).join(",")}`);

  await providerCacheSet(key, res, 24 * 3600);
  return res;
}
