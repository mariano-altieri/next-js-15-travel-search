export const runtime = "nodejs";
import { registerKeyTags } from "@/lib/cache/tags";
import { db } from "@/lib/db";
import { redis, cacheGet, cacheSet, singleflight } from "@/lib/redis";

const HARD_TTL = 90;            // seconds
const SOFT_TTL_MS = 60_000;     // 60s soft TTL
const NEG_TTL = 60;             // for empty/miss

function weekKey(d: Date){ // ISO week (UTC)
  const dt = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = (dt.getUTCDay() + 6) % 7; // 0..6 Mon..Sun
  const thu = new Date(dt); thu.setUTCDate(dt.getUTCDate() - day + 3);
  const week1 = new Date(Date.UTC(thu.getUTCFullYear(),0,4));
  const w = 1 + Math.round(((thu.getTime()-week1.getTime())/86400000 - 3 + ((week1.getUTCDay()+6)%7))/7);
  return `${thu.getUTCFullYear()}-W${String(w).padStart(2,"0")}`;
}

function expandFromSnapshots(snaps: {year:number,month:number,dayBitset:Buffer}[], from: Date, to: Date){
  const out: Record<string, boolean> = {};
  const cur = new Date(from);
  while (cur <= to){
    const y = cur.getUTCFullYear(), m = cur.getUTCMonth()+1, d = cur.getUTCDate();
    const snap = snaps.find(s => s.year===y && s.month===m);
    let ok = false;
    if (snap){
      const idx = d-1, byte = Math.floor(idx/8), bit = idx%8;
      ok = ((snap.dayBitset[byte] >> bit) & 1) === 1;
    }
    out[cur.toISOString().slice(0,10)] = ok;
    cur.setUTCDate(cur.getUTCDate()+1);
  }
  return out;
}

function parseRange(url: URL){
  const r = url.searchParams.get("dates"); // e.g. 2025-10-17..2025-10-24
  if (!r) throw new Error("dates param required");
  const [a,b] = r.split(".."); const from = new Date(`${a}T00:00:00.000Z`); const to = new Date(`${b}T00:00:00.000Z`);
  if (isNaN(from.getTime()) || isNaN(to.getTime()) || to < from) throw new Error("invalid dates");
  return { from, to };
}

export async function GET(req: Request){
  const url = new URL(req.url);
  const ids = (url.searchParams.get("ids") ?? "").split(",").filter(Boolean);
  if (ids.length === 0) return new Response("ids required", { status: 400 });
  const { from, to } = parseRange(url);

  const results: { listingId: string, days: Record<string, boolean>, cache: string }[] = [];
  for (const id of ids){
    const wk = weekKey(from);
    const key = `r:avail:v1:${id}:${wk}`;
    const cached = await cacheGet<Record<string, boolean>>(key);

    // serve if within soft TTL
    if (cached && Date.now() - cached.ts < SOFT_TTL_MS) {
      results.push({ listingId: id, days: cached.payload, cache: "HIT" });
      continue;
    }

    const payload = await singleflight(key, async () => {
      // compute from PG
      const years = new Set<number>(); const months = new Set<number>();
      const cur = new Date(from);
      while (cur <= to){ years.add(cur.getUTCFullYear()); months.add(cur.getUTCMonth()+1); cur.setUTCDate(cur.getUTCDate()+1); }
      const snaps = await db.availabilitySnapshot.findMany({
        where: { listingId: id, year: { in: [...years] }, month: { in: [...months] } },
        select: { year: true, month: true, dayBitset: true },
      });
      if (snaps.length === 0){
        await cacheSet(key, {}, NEG_TTL);
        await registerKeyTags(key, [`hotel:${id}`]);
        return {};
      }
      const days = expandFromSnapshots(snaps.map(s => ({ ...s, dayBitset: Buffer.from(s.dayBitset) })), from, to);
      await cacheSet(key, days, HARD_TTL);
      await registerKeyTags(key, [`hotel:${id}`]);
      return days;
    });

    results.push({ listingId: id, days: payload, cache: cached ? "STALE->REFRESH" : "MISS" });
  }

  return Response.json({ range: { from: from.toISOString().slice(0,10), to: to.toISOString().slice(0,10) }, results });
}
