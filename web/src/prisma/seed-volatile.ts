import { db } from "@/lib/db";

function daysInMonth(y:number,m:number){ return new Date(y, m, 0).getDate(); }
function toBitset(days:number, pctOpen=0.75) {
  const bytes = new Uint8Array(Math.ceil(days/8));
  for (let d=1; d<=days; d++) if (Math.random() < pctOpen) bytes[(d-1)>>3] |= 1 << ((d-1)&7);
  return Buffer.from(bytes);
}
function utcMidnight(y:number,m:number,d:number){ return new Date(Date.UTC(y, m-1, d)); }

export async function seedVolatileForBBox(
  bbox: [number, number, number, number],
  monthsAhead = 3
) {
  const [minLat, minLon, maxLat, maxLon] = bbox;
  // candidate listings in bbox
  const listings = await db.listing.findMany({
    where: {
      status: "ACTIVE",
      latitude:  { gte: minLat, lte: maxLat },
      longitude: { gte: minLon, lte: maxLon },
    },
    select: { id: true },
  });
  if (!listings.length) return { seeded: 0, considered: 0 };

  // filter to those missing ANY price
  const ids = listings.map(l => l.id);
  const priced = await db.priceSample.groupBy({
    by: ["listingId"],
    where: { listingId: { in: ids } },
    _count: { listingId: true },
  });
  const pricedSet = new Set(priced.map(p => p.listingId));
  const target = ids.filter(id => !pricedSet.has(id));
  if (!target.length) return { seeded: 0, considered: ids.length };

  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

  for (const listingId of target) {
    for (let mOff=0; mOff<monthsAhead; mOff++) {
      const dt = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth()+mOff, 1));
      const y = dt.getUTCFullYear(); const m = dt.getUTCMonth()+1;
      const days = daysInMonth(y, m);

      await db.availabilitySnapshot.upsert({
        where: { listingId_year_month_granularity: { listingId, year: y, month: m, granularity: "DAY" } },
        update: { dayBitset: toBitset(days) },
        create: { listingId, year: y, month: m, dayBitset: toBitset(days) },
      });

      for (let d=1; d<=days; d++) {
        const date = utcMidnight(y, m, d);
        const price = 80_00 + Math.floor(Math.random()*120_00);
        await db.priceSample.upsert({
          where: { listingId_date_currency: { listingId, date, currency: "USD" } },
          update: { minPriceCents: price },
          create: { listingId, date, currency: "USD", minPriceCents: price },
        });
      }
    }
  }
  return { seeded: target.length, considered: ids.length };
}
