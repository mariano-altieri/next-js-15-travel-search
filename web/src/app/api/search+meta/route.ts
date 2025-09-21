/* eslint-disable @typescript-eslint/no-explicit-any */
export const runtime = "nodejs";

import { RawQuerySchema } from "@/lib/search/schema";
import { makeCanonicalQuery } from "@/lib/search/canonical";
import { destToTiles } from "@/lib/search/tiles";
import { buildSearchSet } from "@/lib/search/searchset";
import { db } from "@/lib/db";
import { orderById } from "@/lib/util/order";
import { getCity } from "@/lib/geo/cities";
import { geocodeCitySlug } from "@/lib/geo/geocode";
import { enqueueOnce, getJobStatus } from "@/lib/jobs/ingest";
import { ingestOSMForBBox } from "@/lib/ingest/osmIngest";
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
  const url = new URL(req.url);
  const traceId = startTrace("/api/search+meta", Object.fromEntries(url.searchParams));

  return await withTrace(traceId, async () => {
    try {
      const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10));
      const size = Math.min(50, Math.max(5, parseInt(url.searchParams.get("size") || "20", 10)));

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

      const parsed = RawQuerySchema.parse(raw);
      const cq = makeCanonicalQuery(parsed);
      let cqEff = cq;

      // canonicalize + geocode span (mutates cqEff when needed)
      await span(traceId, "canonicalize+geocode", async () => {
        if (cqEff.dest.kind === "city") {
          const known = getCity(cqEff.dest.slug);
          if (!known) {
            const gc = await geocodeCitySlug(cqEff.dest.slug);
            if (gc) {
              cqEff = { ...cqEff, dest: { ...cqEff.dest, center: gc.center, bbox: gc.bbox } };
              console.log(`[search+meta] geocoded '${(cqEff.dest as any).slug}' via Nominatim`);
            } else {
              console.log(`[search+meta] geocode miss for '${cqEff.dest.slug}'`);
            }
          }
        }
      });

      // Guard invalid bbox (early return with trace header)
      if (cqEff.dest.kind === "city" && !isValidBBox(cqEff.dest.bbox)) {
        const ingestKey = `ingest:${cqEff.dest.slug}`;
        console.warn(`[search+meta] invalid bbox for ${cqEff.dest.slug}, skipping tile build`);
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
            meta: [],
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

      // Tiles + build set
      let { precision, tiles } = await span(traceId, "tiles", () => destToTiles(cqEff.dest));
      let { orderedIds } = await span(traceId, "buildSet", () => buildSearchSet(tiles, cqEff));

      // Adaptive widen + optional coarsen (single span)
      orderedIds = await span(traceId, "widenIfNeeded", async () => {
        if (orderedIds.length < 20 && cqEff.dest.kind !== "bbox") {
          const [minLat, minLon, maxLat, maxLon] = cqEff.dest.bbox;
          const padLat = (maxLat - minLat) * 0.25 || 0.15;
          const padLon = (maxLon - minLon) * 0.25 || 0.15;
          const expanded = [minLat - padLat, minLon - padLon, maxLat + padLat, maxLon + padLon] as [
            number, number, number, number
          ];
          const t2 = destToTiles({ ...cqEff.dest, bbox: expanded } as any);
          const r2 = await buildSearchSet(t2.tiles, cqEff);
          if (r2.orderedIds.length > orderedIds.length) {
            orderedIds = r2.orderedIds;
            precision = t2.precision;
            tiles = t2.tiles;
          }
        }
        if (orderedIds.length < 10 && cqEff.dest.kind !== "bbox") {
          const p3 = Math.max(3, precision - 1);
          const t3 = destToTiles({ ...cqEff.dest, bbox: cqEff.dest.bbox } as any, p3);
          const r3 = await buildSearchSet(t3.tiles, cqEff);
          if (r3.orderedIds.length > orderedIds.length) {
            orderedIds = r3.orderedIds;
            precision = t3.precision;
            tiles = t3.tiles;
          }
        }
        return orderedIds;
      });

      // Maybe enqueue ingest if thin results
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

      // Paginate & fetch meta (spanned)
      const pageData = await span(traceId, "paginate", () => paginate(orderedIds, page, size));
      const metaRows = await span(traceId, "fetchMeta", () =>
        db.listing.findMany({
          where: { id: { in: pageData.ids } },
          select: {
            id: true,
            name: true,
            city: true,
            countryCode: true,
            propertyType: true,
            reviewRating: true,
            media: { select: { url: true, sortOrder: true }, take: 1, orderBy: { sortOrder: "asc" } },
            listingAmenities: { select: { amenity: { select: { code: true } } } },
          },
        })
      );

      const meta = orderById(metaRows, pageData.ids).map((l) => ({
        id: l.id,
        name: l.name,
        location: [l.city, l.countryCode].filter(Boolean).join(", "),
        propertyType: l.propertyType,
        rating: l.reviewRating ?? null,
        photo: l.media[0]?.url ?? null,
        amenities: l.listingAmenities.map((a) => a.amenity.code),
      }));

      // Annotate a few fields
      setField(traceId, "cohortKey", cqEff.cohortKey);
      setField(traceId, "tiles.count", tiles.length);
      setField(traceId, "total", pageData.total);

      const ingestKey = cqEff.dest.kind === "city" ? `ingest:${cqEff.dest.slug}` : "ingest:n/a";

      endTrace(traceId);

      const headers = new Headers();
      headers.set("X-Trace-Id", traceId);
      headers.set("Cache-Control", "public, s-maxage=1800, stale-while-revalidate=1800");
      headers.set("X-Cohort-Key", cqEff.cohortKey);
      if (ingestQueued) headers.set("X-Ingest-Queued", "1");
      headers.set("X-Ingest-Key", ingestKey);

      return new Response(
        JSON.stringify({
          ok: true,
          ingestQueued,
          job: getJobStatus(ingestKey),
          cohortKey: cqEff.cohortKey,
          weekBuckets: cqEff.weekBuckets,
          guestBucket: cqEff.guestBucket,
          filters: cqEff.filters,
          sort: cqEff.sort,
          tiles: { precision, count: tiles.length },
          total: pageData.total,
          page: pageData.page,
          size: pageData.size,
          nextPage: pageData.nextPage,
          ids: pageData.ids,
          meta,
        }),
        { headers },
      );
    } catch (e: unknown) {
      endTrace(traceId);
      return Response.json(
        { ok: false, error: e instanceof Error ? e.message : "Unknown error" },
        { status: 400, headers: { "X-Trace-Id": traceId } },
      );
    }
  });
}
