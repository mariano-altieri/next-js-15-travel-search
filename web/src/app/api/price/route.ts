export const runtime = "nodejs";
import { registerKeyTags } from "@/lib/cache/tags";
import { db } from "@/lib/db";
import { cacheGet, cacheSet, singleflight } from "@/lib/redis";

const HARD_TTL = 60;
const SOFT_TTL_MS = 45_000;

export async function GET(req: Request){
  const url = new URL(req.url);
  const ids = (url.searchParams.get("ids") ?? "").split(",").filter(Boolean);
  const date = url.searchParams.get("date"); // single day "YYYY-MM-DD"
  const cur = (url.searchParams.get("cur") ?? "USD").toUpperCase();
  if (!ids.length || !date) return new Response("ids,date required", { status: 400 });

  const out: { listingId: string, date: string, currency: string, minPriceCents: number, cache: string }[] = [];
  for (const id of ids){
    const key = `r:price:v1:${id}:${date}:${cur}`;
    const cached = await cacheGet<{cents:number}>(key);
    if (cached && Date.now() - cached.ts < SOFT_TTL_MS) {
      out.push({ listingId: id, date, currency: cur, minPriceCents: cached.payload.cents, cache: "HIT" });
      continue;
    }
    const res = await singleflight(key, async () => {
      const ps = await db.priceSample.findUnique({ where: { listingId_date_currency: { listingId: id, date: new Date(`${date}T00:00:00.000Z`), currency: cur } } });
      const cents = ps?.minPriceCents ?? null;
      await cacheSet(key, { cents }, HARD_TTL);
      await registerKeyTags(key, [`hotel:${id}`]);
      return { cents };
    });
    out.push({ listingId: id, date, currency: cur, minPriceCents: res.cents ?? 0, cache: cached ? "STALE->REFRESH" : "MISS" });
  }
  return Response.json({ results: out });
}
