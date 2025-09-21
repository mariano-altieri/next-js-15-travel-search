// Ensure this file runs on the Node runtime only (your callers should set `export const runtime = "nodejs"`)
// Import: Turbopack sometimes dislikes default ESM here; use require() in Node runtime.
import geohash from "ngeohash";
  
  export function choosePrecision(
    [minLat, minLon, maxLat, maxLon]: [number, number, number, number]
  ) {
    const latSpan = Math.max(0.000001, Math.abs(maxLat - minLat));
    const lonSpan = Math.max(0.000001, Math.abs(maxLon - minLon));
    const span = Math.max(latSpan, lonSpan);
    if (span > 10) return 3;
    if (span > 2.5) return 4;
    if (span > 0.6) return 5;
    if (span > 0.15) return 6;
    return 7;
  }
  
  /** Cover a bbox with geohash tiles at a given precision (deduped). */
  export function coverBBox(
    bbox: [number, number, number, number],
    precision: number,
    limit = 2000
  ): string[] {
    const [minLat, minLon, maxLat, maxLon] = bbox;
    const seen = new Set<string>();
  
    // Estimate cell size by encoding the bbox center at the chosen precision,
    // then decoding its bbox to get height/width.
    const cLat = (minLat + maxLat) / 2;
    const cLon = (minLon + maxLon) / 2;
    const centerHash = geohash.encode(cLat, cLon, precision);
    const [cMinLat, cMinLon, cMaxLat, cMaxLon] = geohash.decode_bbox(centerHash);
    const latStep = Math.max(1e-6, Math.abs(cMaxLat - cMinLat)) * 0.9;
    const lonStep = Math.max(1e-6, Math.abs(cMaxLon - cMinLon)) * 0.9;
  
    for (let lat = minLat; lat <= maxLat; lat += latStep) {
      for (let lon = minLon; lon <= maxLon; lon += lonStep) {
        const gh = geohash.encode(lat, lon, precision);
        if (!seen.has(gh)) {
          seen.add(gh);
          if (seen.size >= limit) break;
        }
      }
    }
    return Array.from(seen);
  }
  
  export function bboxForHash(gh: string): [number, number, number, number] {
    return geohash.decode_bbox(gh); // [minLat, minLon, maxLat, maxLon]
  }
  
  export function centerOf(
    [minLat, minLon, maxLat, maxLon]: [number, number, number, number]
  ): [number, number] {
    return [(minLat + maxLat) / 2, (minLon + maxLon) / 2];
  }
  