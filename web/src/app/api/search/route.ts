/* eslint-disable @typescript-eslint/no-explicit-any */
export const runtime = "nodejs";

import { RawQuerySchema } from "@/lib/search/schema";
import { makeCanonicalQuery } from "@/lib/search/canonical";
import { destToTiles } from "@/lib/search/tiles";
import { buildSearchSet } from "@/lib/search/searchset";
import { db } from "@/lib/db";
import { getCity } from "@/lib/geo/cities";
import { ingestOSMForBBox } from "@/lib/ingest/osmIngest";
import { geocodeCitySlug } from "@/lib/geo/geocode";
import { enqueueOnce, getJobStatus } from "@/lib/jobs/ingest"; // ensure this points to the single jobs module
import { slugToCityCountry } from "@/lib/geo/slug";
import { startTrace, span, setField, endTrace } from "@/lib/metrics/tracer";
import { withTrace } from "@/lib/metrics/als";

function isValidBBox(b?: [number, number, number, number]) {
  return !!b && isFinite(b[0]) && isFinite(b[1]) && isFinite(b[2]) && isFinite(b[3]) && b[0] < b[2] && b[1] < b[3];
}

function paginate<T>(arr: T[], page: number, size: number) {
  const total = arr.length;
  const start = Math.max(0, (page - 1) * size);
  const slice = arr.slice(start, start + size);
  return { total, page, size, ids: slice, nextPage: start + size < total ? page + 1 : null };
}

export async function GET(req: Request) {
  // start trace early
  const url = new URL(req.url);
  const traceId = startTrace("/api/search", Object.fromEntries(url.searchParams));

  return await withTrace(traceId, async () => {
  try {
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
          .map(([k, v]) => [k.replace(/^filters\./, ""), v.includes(",") ? v.split(",") : v]),
      ),
    };
    const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10));
    const size = Math.min(50, Math.max(5, parseInt(url.searchParams.get("size") || "20", 10)));

    const parsed = RawQuerySchema.parse(raw);

    // canonicalize + (maybe) geocode
    let cqEff = await span(traceId, "canonicalize+geocode", async () => {
      const cq = makeCanonicalQuery(parsed);
      let eff = cq;

      if (eff.dest.kind === "city") {
        const known = getCity(eff.dest.slug);
        if (!known) {
          const gc = await geocodeCitySlug(eff.dest.slug);
          if (gc) {
            eff = { ...eff, dest: { ...eff.dest, center: gc.center, bbox: gc.bbox } };
            console.log(`[search] geocoded '${(eff.dest as any).slug}' via Nominatim`);
          } else {
            console.log(`[search] geocode miss for '${eff.dest.slug}'`);
          }
        }
      }

      // Heuristic bbox from existing listings if center ~ (0,0)
      if (eff.dest.kind === "city" && Math.abs(eff.dest.center[0]) < 0.001 && Math.abs(eff.dest.center[1]) < 0.001) {
        const cityToken = eff.dest.slug.split("-")[0];
        const rows = await db.listing.findMany({
          where: { city: { contains: cityToken, mode: "insensitive" }, status: "ACTIVE" },
          select: { latitude: true, longitude: true },
          take: 5000,
        });
        if (rows.length) {
          let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
          for (const r of rows) {
            if (r.latitude < minLat) minLat = r.latitude;
            if (r.latitude > maxLat) maxLat = r.latitude;
            if (r.longitude < minLon) minLon = r.longitude;
            if (r.longitude > maxLon) maxLon = r.longitude;
          }
          const padLat = (maxLat - minLat) * 0.15 || 0.1;
          const padLon = (maxLon - minLon) * 0.15 || 0.1;
          eff = {
            ...eff,
            dest: {
              kind: "city",
              slug: eff.dest.slug,
              center: [(minLat + maxLat) / 2, (minLon + maxLon) / 2],
              bbox: [minLat - padLat, minLon - padLon, maxLat + padLat, maxLon + padLon],
              regionTag: eff.dest.regionTag,
            },
          };
        }
      }

      return eff;
    });

    // Guard invalid bbox (early return with trace header)
    if (cqEff.dest.kind === "city" && !isValidBBox(cqEff.dest.bbox)) {
      const ingestKey = `ingest:${cqEff.dest.slug}`;
      console.warn(`[search] invalid bbox for ${cqEff.dest.slug}, skipping tile build`);
      endTrace(traceId);
      return new Response(
        JSON.stringify({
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
        }),
        {
          headers: new Headers({
            "X-Trace-Id": traceId,
            "Cache-Control": "no-store",
            "X-Cohort-Key": cqEff.cohortKey,
            "X-Ingest-Queued": "1",
            "X-Ingest-Key": ingestKey,
          }),
        },
      );
    }

    // Tiles + build
    const tilesSel = await span(traceId, "tiles", () => destToTiles(cqEff.dest));
    let { orderedIds } = await span(traceId, "buildSet", () => buildSearchSet(tilesSel.tiles, cqEff));

    // Adaptive widen
    orderedIds = await span(traceId, "widenIfNeeded", async () => {
      if (orderedIds.length < 20 && cqEff.dest.kind !== "bbox") {
        const [minLat, minLon, maxLat, maxLon] = cqEff.dest.bbox;
        const padLat = (maxLat - minLat) * 0.25 || 0.15;
        const padLon = (maxLon - minLon) * 0.25 || 0.15;
        const expanded = [minLat - padLat, minLon - padLon, maxLat + padLat, maxLon + padLon] as [
          number, number, number, number
        ];
        const widened = { ...cqEff, dest: { ...cqEff.dest, bbox: expanded } };
        const sel2 = destToTiles(widened.dest);
        const res2 = await buildSearchSet(sel2.tiles, widened);
        if (res2.orderedIds.length > orderedIds.length) {
          cqEff = widened;
          (tilesSel as any) = sel2;
          return res2.orderedIds;
        }
      }
      return orderedIds;
    });

    // Maybe enqueue ingest if thin
    let ingestQueued = false;
    await span(traceId, "maybeEnqueueIngest", async () => {
      if (orderedIds.length < 20 && cqEff.dest.kind === "city") {
        const known = getCity(cqEff.dest.slug);
        const bbox = (known?.bbox ?? cqEff.dest.bbox) as [number, number, number, number];
        if (bbox) {
          const { cityName, countryCode } = slugToCityCountry(cqEff.dest.slug);
          const key = `ingest:${cqEff.dest.slug}`;
          console.log(`[on-demand] queue OSM ingest for ${cqEff.dest.slug} bbox=${bbox.map(n => n.toFixed(3)).join(",")}`);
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
    });

    const ingestKey = cqEff.dest.kind === "city" ? `ingest:${cqEff.dest.slug}` : "ingest:n/a";
    const pageData = await span(traceId, "paginate", () => paginate(orderedIds, page, size));

    // annotate a few useful fields
    setField(traceId, "cohortKey", cqEff.cohortKey);
    setField(traceId, "tiles.count", tilesSel.tiles.length);
    setField(traceId, "total", pageData.total);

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

    endTrace(traceId);

    const headers = new Headers();
    headers.set("X-Trace-Id", traceId);
    headers.set("Cache-Control", "public, s-maxage=1800, stale-while-revalidate=1800");
    const tileTags = tilesSel.tiles.map(t => `tile:${t}`).join(" ");
    headers.set("Surrogate-Key", `cohort:${cqEff.cohortKey} ${tileTags}`);
    headers.set("X-Cohort-Key", cqEff.cohortKey);
    if (ingestQueued) headers.set("X-Ingest-Queued", "1");
    headers.set("X-Ingest-Key", ingestKey);

    return new Response(JSON.stringify(res), { status: 200, headers });
  } catch (e: unknown) {
    endTrace(traceId);
    return Response.json(
      { ok: false, error: e instanceof Error ? e.message : "Unknown error" },
      { status: 400, headers: { "X-Trace-Id": traceId } },
    );
  }
  });
}
