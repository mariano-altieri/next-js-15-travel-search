/* eslint-disable @typescript-eslint/no-explicit-any */
// Minimal OSM Overpass client (free).
// Fetches hotels/resorts in a bbox. Normalizes to a compact shape.

export type OSMHotel = {
    externalId: string;        // "node/123" | "way/123" | "relation/123"
    name: string;
    latitude: number;
    longitude: number;
    website?: string | null;
    stars?: number | null;
    raw?: Record<string, any>;
  };
  
  const OVERPASS = "https://overpass-api.de/api/interpreter";
  
  function buildQuery([minLat, minLon, maxLat, maxLon]: [number, number, number, number]) {
    // tourism=hotel or resort; nodes/ways/relations; return center for area geometries.
    return `
      [out:json][timeout:30];
      (
        node["tourism"~"hotel|resort"](${minLat},${minLon},${maxLat},${maxLon});
        way["tourism"~"hotel|resort"](${minLat},${minLon},${maxLat},${maxLon});
        relation["tourism"~"hotel|resort"](${minLat},${minLon},${maxLat},${maxLon});
      );
      out center tags;
    `;
  }
  
  export async function fetchOSMHotels(bbox: [number, number, number, number]): Promise<OSMHotel[]> {
    const q = buildQuery(bbox);
    const r = await fetch(OVERPASS, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: q,
    });
    if (!r.ok) throw new Error(`Overpass ${r.status}`);
    const json = await r.json();
    const els: any[] = json.elements ?? [];
    return els
      .map((el) => {
        const lat = el.lat ?? el.center?.lat;
        const lon = el.lon ?? el.center?.lon;
        if (typeof lat !== "number" || typeof lon !== "number") return null;
        const name = (el.tags?.name as string) ?? "Unnamed";
        const stars = el.tags?.stars ? Number(el.tags.stars) : null;
        const website = (el.tags?.website || el.tags?.url || null) as string | null;
        return {
          externalId: `${el.type}/${el.id}`,
          name,
          latitude: lat,
          longitude: lon,
          website,
          stars,
          raw: el.tags ?? {},
        } as OSMHotel;
      })
      .filter(Boolean) as OSMHotel[];
  }
  