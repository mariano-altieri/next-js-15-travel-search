/* eslint-disable @typescript-eslint/no-explicit-any */
export const runtime = "nodejs";

import { RawQuerySchema } from "@/lib/search/schema";
import { makeCanonicalQuery } from "@/lib/search/canonical";
import { destToTiles } from "@/lib/search/tiles";
import { buildSearchSet } from "@/lib/search/searchset";
import { db } from "@/lib/db";
import { getCity } from "@/lib/geo/cities";
import { ingestOSMForBBox } from "@/lib/ingest/osmIngest";
// NEW imports
import { geocodeCitySlug } from "@/lib/geo/geocode";
import { enqueueOnce, getJobStatus } from "@/lib/jobs/ingest"; // adjust if your file is "@/lib/jobs/ingest"
import { slugToCityCountry } from "@/lib/geo/slug";

function isValidBBox(b?: [number, number, number, number]) {
  return !!b && isFinite(b[0]) && isFinite(b[1]) && isFinite(b[2]) && isFinite(b[3])
    && b[0] < b[2] && b[1] < b[3];
}


function paginate<T>(arr: T[], page: number, size: number) {
  const total = arr.length;
  const start = Math.max(0, (page - 1) * size);
  const slice = arr.slice(start, start + size);
  return {
    total,
    page,
    size,
    ids: slice,
    nextPage: start + size < total ? page + 1 : null,
  };
}

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    // Parse raw query (same shape as canonical test route)
    const raw = {
      dest: url.searchParams.get("dest"),
      dates: url.searchParams.get("dates"),
      guests: url.searchParams.get("guests") ?? undefined,
      sort: url.searchParams.get("sort") ?? undefined,
      currency: url.searchParams.get("currency") ?? undefined,
      locale: url.searchParams.get("locale") ?? undefined,
      filters: Object.fromEntries(
        Array.from(url.searchParams.entries())
          .filter(([k]) => k.startsWith("filters."))
          .map(([k, v]) => {
            const key = k.replace(/^filters\./, "");
            return [key, v.includes(",") ? v.split(",") : v];
          }),
      ),
    };
    const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10));
    const size = Math.min(50, Math.max(5, parseInt(url.searchParams.get("size") || "20", 10)));

    const parsed = RawQuerySchema.parse(raw);
    const cq = makeCanonicalQuery(parsed);

    let cqEff = cq;

    // If it's a city slug we don't know in cities.ts, try Nominatim (cached), and use its bbox for this request
    if (cqEff.dest.kind === "city") {
      const known = getCity(cqEff.dest.slug);
      if (!known) {
        const gc = await geocodeCitySlug(cqEff.dest.slug);
        if (gc) {
          cqEff = { ...cqEff, dest: { ...cqEff.dest, center: gc.center, bbox: gc.bbox } };
          console.log(`[search] geocoded '${(cqEff.dest as any).slug}' via Nominatim`);
        } else {
          console.log(`[search] geocode miss for '${cqEff.dest.slug}'`);
        }
      }
    }

    // If city bbox is a placeholder (near 0,0), try to derive from listings
    if (cq.dest.kind === "city" && Math.abs(cq.dest.center[0]) < 0.001 && Math.abs(cq.dest.center[1]) < 0.001) {
        const cityToken = cq.dest.slug.split("-")[0]; // "miami" from "miami-us"
        const rows = await db.listing.findMany({
        where: { city: { contains: cityToken, mode: "insensitive" }, status: "ACTIVE" },
        select: { latitude: true, longitude: true },
        take: 5000,
        });
        if (rows.length) {
        let minLat =  90, maxLat = -90, minLon =  180, maxLon = -180;
        for (const r of rows) {
            if (r.latitude < minLat) minLat = r.latitude;
            if (r.latitude > maxLat) maxLat = r.latitude;
            if (r.longitude < minLon) minLon = r.longitude;
            if (r.longitude > maxLon) maxLon = r.longitude;
        }
        // pad bbox a bit
        const padLat = (maxLat - minLat) * 0.15 || 0.1;
        const padLon = (maxLon - minLon) * 0.15 || 0.1;
        cq.dest = {
            kind: "city",
            slug: cq.dest.slug,
            center: [(minLat + maxLat) / 2, (minLon + maxLon) / 2],
            bbox: [minLat - padLat, minLon - padLon, maxLat + padLat, maxLon + padLon],
            regionTag: cq.dest.regionTag,
        };
        }
    }

    // GUARD: if bbox invalid, return empty + ingest status so UI can show banner & retry
    if (cqEff.dest.kind === "city" && !isValidBBox(cqEff.dest.bbox)) {
      const ingestKey = `ingest:${cqEff.dest.slug}`;
      console.warn(`[search] invalid bbox for ${cqEff.dest.slug}, skipping tile build`);
      return new Response(JSON.stringify({
        ok: true,
        ingestQueued: true,
        job: getJobStatus(ingestKey),
        cohortKey: cqEff.cohortKey,
        weekBuckets: cqEff.weekBuckets,
        guestBucket: cqEff.guestBucket,
        filters: cqEff.filters,
        sort: cqEff.sort,
        tiles: { precision: 0, count: 0 },
        total: 0,
        page,
        size,
        nextPage: null,
        ids: [],
      }), {
        headers: new Headers({
          "Cache-Control": "no-store",
          "X-Cohort-Key": cqEff.cohortKey,
          "X-Ingest-Queued": "1",
          "X-Ingest-Key": ingestKey,
        })
      });
    }

  

    // Derive tiles from destination
    const { precision, tiles } = destToTiles(cqEff.dest);
    let tilesSel = { precision, tiles };
    let { orderedIds } = await buildSearchSet(tilesSel.tiles, cqEff);

    // If too few results, pad bbox and retry once
    if (orderedIds.length < 20 && cq.dest.kind !== "bbox") {
      const [minLat, minLon, maxLat, maxLon] = cq.dest.bbox;
      const padLat = (maxLat - minLat) * 0.25 || 0.15;
      const padLon = (maxLon - minLon) * 0.25 || 0.15;
      const expanded = [minLat - padLat, minLon - padLon, maxLat + padLat, maxLon + padLon] as [number,number,number,number];

      // mutate the canonical dest only for this request (don’t change cohort hashing unless you want to)
      const widened = { ...cq, dest: { ...cq.dest, bbox: expanded } };
      const sel2 = destToTiles(widened.dest);
      const res2 = await buildSearchSet(sel2.tiles, widened);

      if (res2.orderedIds.length > orderedIds.length) {
        orderedIds = res2.orderedIds;
        tilesSel = sel2;
      }
    }


    // If we likely have no data (very small result set later), proactively queue ingest.
    const city = cq.dest.kind === "city" ? getCity(cq.dest.slug) : null;
    if (city) {
      // quick existence check: do we have any ACTIVE listings near city bbox?
      const exists = await db.listing.findFirst({
        where: {
          status: "ACTIVE",
          latitude: { gte: city.bbox[0], lte: city.bbox[2] },
          longitude: { gte: city.bbox[1], lte: city.bbox[3] },
        },
        select: { id: true },
      });
      if (!exists) {
        // fire-and-forget background ingest (does not block this request)
        enqueueOnce(`ingest:${city.slug}`, async () => {
          await ingestOSMForBBox(city.bbox, { city: city.cityName, countryCode: city.countryCode });
          // Optional: run your prewarm for this cohort here, or rely on next requests to fill Redis.
        });
      }
    }

    let ingestQueued = false;

    if (orderedIds.length < 20 && cqEff.dest.kind === "city") {
      // prefer known city bbox, otherwise use the effective (geocoded/derived) one
      const known = getCity(cqEff.dest.slug);
      const bbox = (known?.bbox ?? cqEff.dest.bbox) as [number, number, number, number];

      if (bbox) {
        const { cityName, countryCode } = slugToCityCountry(cqEff.dest.slug);
        const key = `ingest:${cqEff.dest.slug}`;
        console.log(`[on-demand] queue OSM ingest for ${cqEff.dest.slug} bbox=${bbox.map(n=>n.toFixed(3)).join(",")}`);
        enqueueOnce(key, async () => {
          console.log(`[on-demand] ingest start for ${(cqEff.dest as any).slug}`);
          await ingestOSMForBBox(bbox, {
            city: known?.cityName ?? cityName,
            countryCode: known?.countryCode ?? countryCode,
          });
          console.log(`[on-demand] ingest complete for ${(cqEff.dest as any).slug}`);
        });
        ingestQueued = true;
      }
    }


     const ingestKey = cqEff.dest.kind === "city" ? `ingest:${(cqEff.dest as any).slug}` : "ingest:n/a";
    const pageData = paginate(orderedIds, page, size);

    const res = {
      ok: true,
      ingestQueued,
      job: getJobStatus(ingestKey),
      cohortKey: cqEff.cohortKey,
      weekBuckets: cqEff.weekBuckets,
      guestBucket: cqEff.guestBucket,
      filters: cqEff.filters,
      sort: cqEff.sort,
      tiles: { precision: tilesSel.precision, count: tilesSel.tiles.length },
      total: pageData.total,
      page: pageData.page,
      size: pageData.size,
      nextPage: pageData.nextPage,
      ids: pageData.ids,
    };
    
    const headers = new Headers();
    headers.set("Cache-Control", "public, s-maxage=1800, stale-while-revalidate=1800");
    const tileTags = tilesSel.tiles.map(t => `tile:${t}`).join(" ");
    headers.set("Surrogate-Key", `cohort:${cqEff.cohortKey} ${tileTags}`);
    headers.set("X-Cohort-Key", cqEff.cohortKey);
    if (ingestQueued) headers.set("X-Ingest-Queued", "1");
    headers.set("X-Ingest-Key", ingestKey);
    
    return new Response(JSON.stringify(res), { status: 200, headers });
    
    

  } catch (e: unknown) {
    return Response.json({ ok: false, error: e instanceof Error ? e.message : "Unknown error" }, { status: 400 });
  }
}
