export const runtime = "nodejs";

import { registerKeyTags } from "@/lib/cache/tags";
import { db } from "@/lib/db";
import { cacheGet, cacheSet, singleflight } from "@/lib/redis";

// TTLs match your existing volatile endpoints
const AVAIL_HARD_TTL = 90;
const AVAIL_SOFT_MS  = 60_000;
const PRICE_HARD_TTL = 60;
const PRICE_SOFT_MS  = 45_000;

function weekKey(d: Date){
  const dt = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = (dt.getUTCDay()+6)%7;
  const thu = new Date(dt); thu.setUTCDate(dt.getUTCDate()-day+3);
  const week1 = new Date(Date.UTC(thu.getUTCFullYear(),0,4));
  const w = 1 + Math.round(((thu.getTime()-week1.getTime())/86400000 - 3 + ((week1.getUTCDay()+6)%7))/7);
  return `${thu.getUTCFullYear()}-W${String(w).padStart(2,"0")}`;
}
function parseRange(dates: string){ const [a,b]=dates.split(".."); return { from:new Date(`${a}T00:00:00Z`), to:new Date(`${b}T00:00:00Z`) }; }
function daysBetween(from: Date, to: Date){ return Math.max(1, Math.round((+to-+from)/86400000)); }
function expandFromSnapshots(snaps: {year:number,month:number,dayBitset:Buffer}[], from: Date, to: Date){
  const out: Record<string, boolean> = {}; const cur = new Date(from);
  while (cur <= to){ const y=cur.getUTCFullYear(), m=cur.getUTCMonth()+1, d=cur.getUTCDate();
    const s = snaps.find(x=>x.year===y && x.month===m); let ok=false;
    if (s){ const idx=d-1, byte=idx>>3, bit=idx&7; ok=((s.dayBitset[byte]>>bit)&1)===1; }
    out[cur.toISOString().slice(0,10)] = ok; cur.setUTCDate(cur.getUTCDate()+1);
  } return out;
}

export async function GET(req: Request){
  const url = new URL(req.url);
  const ids = (url.searchParams.get("ids") || "").split(",").filter(Boolean);
  const dates = url.searchParams.get("dates"); const cur = (url.searchParams.get("cur")||"USD").toUpperCase();
  if (!ids.length || !dates) return new Response("ids, dates required", { status: 400 });

  const { from, to } = parseRange(dates);
  const nights = daysBetween(from, to);
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      function send(obj: unknown){
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
      }
      // heartbeat (keep connections alive)
      const hb = setInterval(()=> controller.enqueue(encoder.encode(`event: ping\ndata: {}\n\n`)), 15000);

      try {
        await Promise.all(ids.map(async (id) => {
          // ---- availability (soft TTL) ----
          const wk = weekKey(from);
          const availKey = `r:avail:v1:${id}:${wk}`;
          const cachedA = await cacheGet<Record<string, boolean>>(availKey);
          let days: Record<string, boolean> | null = null;
          if (cachedA && Date.now()-cachedA.ts < AVAIL_SOFT_MS){
            days = cachedA.payload;
          } else {
            days = await singleflight(availKey, async () => {
              // load from PG
              const yrs = new Set<number>(), mos = new Set<number>(); const c = new Date(from);
              while (c <= to){ yrs.add(c.getUTCFullYear()); mos.add(c.getUTCMonth()+1); c.setUTCDate(c.getUTCDate()+1); }
              const snaps = await db.availabilitySnapshot.findMany({
                where: { listingId: id, year: { in: [...yrs] }, month: { in: [...mos] } },
                select: { year:true, month:true, dayBitset:true },
              });
              const dmap = expandFromSnapshots(snaps.map(s => ({ ...s, dayBitset: Buffer.from(s.dayBitset) })), from, to);
              await cacheSet(availKey, dmap, AVAIL_HARD_TTL);
              await registerKeyTags(availKey, [`hotel:${id}`]);
              return dmap;
            });
          }
          const availNights = days ? Object.values(days).filter(Boolean).length : 0;

          // ---- price (soft TTL) — use check-in day for POC ----
          const checkIn = dates.split("..")[0];
          const priceKey = `r:price:v1:${id}:${checkIn}:${cur}`;
          const cachedP = await cacheGet<{cents:number|null}>(priceKey);
          let cents: number | null = null;
          if (cachedP && Date.now()-cachedP.ts < PRICE_SOFT_MS){
            cents = cachedP.payload.cents;
          } else {
            const res = await singleflight(priceKey, async () => {
              const ps = await db.priceSample.findUnique({
                where: { listingId_date_currency: { listingId: id, date: new Date(`${checkIn}T00:00:00Z`), currency: cur } }
              });
              const obj = { cents: ps?.minPriceCents ?? null };
              await cacheSet(priceKey, obj, PRICE_HARD_TTL);
              await registerKeyTags(priceKey, [`hotel:${id}`]);
              return obj;
            });
            cents = res.cents;
          }

          send({ id, availNights, minPriceCents: cents, nights });
        }));
        // done
        controller.enqueue(encoder.encode("event: done\ndata: {}\n\n"));
        clearInterval(hb);
        controller.close();
      } catch (e:unknown){
        controller.enqueue(encoder.encode(`event: error\ndata: ${JSON.stringify({ message: e instanceof Error ? e.message : "Unknown error" })}\n\n`));
        clearInterval(hb);
        controller.close();
      }
    }
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no", // for nginx
    },
  });
}
