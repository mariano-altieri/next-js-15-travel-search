export const runtime = "nodejs";
import { RawQuerySchema } from "@/lib/search/schema";
import { makeCanonicalQuery } from "@/lib/search/canonical";

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const raw = {
      dest: url.searchParams.get("dest"),
      dates: url.searchParams.get("dates"),
      guests: url.searchParams.get("guests") ?? undefined,
      sort: url.searchParams.get("sort") ?? undefined,
      currency: url.searchParams.get("currency") ?? undefined,
      locale: url.searchParams.get("locale") ?? undefined,
      // simple filters parsing: filters.amenities=POOL,WIFI&filters.propertyType=HOTEL,RESORT&filters.priceMax=200
      filters: Object.fromEntries(
        Array.from(url.searchParams.entries())
          .filter(([k]) => k.startsWith("filters."))
          .map(([k, v]) => {
            const key = k.replace(/^filters\./, "");
            return [key, v.includes(",") ? v.split(",") : v];
          }),
      ),
    };
    const parsed = RawQuerySchema.parse(raw);
    const canonical = makeCanonicalQuery(parsed);
    return Response.json({
      ok: true,
      cohortKey: canonical.cohortKey,
      weekBuckets: canonical.weekBuckets,
      guestBucket: canonical.guestBucket,
      filters: canonical.filters,
      sort: canonical.sort,
      fingerprint: canonical.fingerprint,
      dest: canonical.dest,
    });
  } catch (e: unknown) {
    return Response.json({ ok: false, error: e instanceof Error ? e.message : "Unknown error" }, { status: 400 });
  }
}
