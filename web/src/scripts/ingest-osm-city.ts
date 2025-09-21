// RUN: FORCE_REFRESH=1 bun run --bun src/scripts/ingest-osm-city.ts miami-us
// or via package.json script: bun run ingest:osm:city miami-us

process.on("unhandledRejection", (e) => {
    console.error("[ingest] unhandledRejection:", e);
    process.exit(1);
  });
  process.on("uncaughtException", (e) => {
    console.error("[ingest] uncaughtException:", e);
    process.exit(1);
  });
  
  // ❗ use RELATIVE imports (no "@/...")
  import { getCity } from "../lib/geo/cities";
  import { ingestOSMForBBox } from "../lib/ingest/osmIngest";
  
  // optional: only seed volatile for listings in this city that lack prices
  import { db } from "../lib/db";
  
  async function seedVolatileForNewListings(citySlug: string) {
    const city = getCity(citySlug);
    if (!city) {
      console.log(`[seed] unknown city: ${citySlug} → seeding ALL ACTIVE listings missing prices`);
    } else {
      console.log(`[seed] target bbox: ${city.bbox.map((n) => n.toFixed(3)).join(",")}`);
    }
  
    const targets = await db.listing.findMany({
      where: {
        status: "ACTIVE",
        ...(city ? {
          latitude:  { gte: city.bbox[0], lte: city.bbox[2] },
          longitude: { gte: city.bbox[1], lte: city.bbox[3] },
        } : {}),
      },
      select: { id: true },
    });
  
    const ids = targets.map((t) => t.id);
    if (!ids.length) { console.log("[seed] no ACTIVE listings found to seed"); return; }
  
    const withAnyPrice = await db.priceSample.groupBy({
      by: ["listingId"],
      where: { listingId: { in: ids } },
      _count: { listingId: true },
    });
    const priced = new Set(withAnyPrice.map((r) => r.listingId));
    const toSeed = ids.filter((id) => !priced.has(id));
  
    if (!toSeed.length) { console.log("[seed] all listings already have price/availability"); return; }
  
    const now = new Date();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  
    function daysInMonth(y:number,m:number){ return new Date(y, m, 0).getDate(); }
    function toBitset(days:number, pctOpen=0.75) {
      const bytes = new Uint8Array(Math.ceil(days/8));
      for (let d=1; d<=days; d++) if (Math.random() < pctOpen) bytes[(d-1)>>3] |= 1 << ((d-1)&7);
      return Buffer.from(bytes);
    }
    function utcMidnight(y:number,m:number,d:number){ return new Date(Date.UTC(y, m-1, d)); }
  
    let snapshots = 0, prices = 0;
    for (const listingId of toSeed) {
      for (let mOff=0; mOff<3; mOff++) {
        const dt = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth()+mOff, 1));
        const y = dt.getUTCFullYear(); const m = dt.getUTCMonth()+1;
        const days = daysInMonth(y, m);
        await db.availabilitySnapshot.upsert({
          where: { listingId_year_month_granularity: { listingId, year: y, month: m, granularity: "DAY" } },
          update: { dayBitset: toBitset(days) },
          create: { listingId, year: y, month: m, dayBitset: toBitset(days) },
        });
        snapshots++;
        for (let d=1; d<=days; d++) {
          const date = utcMidnight(y, m, d);
          const price = 80_00 + Math.floor(Math.random()*120_00);
          await db.priceSample.upsert({
            where: { listingId_date_currency: { listingId, date, currency: "USD" } },
            update: { minPriceCents: price },
            create: { listingId, date, currency: "USD", minPriceCents: price },
          });
          prices++;
        }
      }
    }
    console.log(`[seed] wrote ${snapshots} availability snapshots & ${prices} prices for ${toSeed.length} listings`);
  }
  
  async function main() {
    const slug = process.argv[2] || "miami-us";
    console.log(`[ingest] start city=${slug}`);
    const city = getCity(slug);
    if (!city) throw new Error(`Unknown city slug: ${slug}`);
  
    const padded = (() => {
      const [a,b,c,d] = city.bbox;
      const padLat = (c - a) * 0.15, padLon = (d - b) * 0.15;
      return [a - padLat, b - padLon, c + padLat, d + padLon] as [number,number,number,number];
    })();
    console.log(`[ingest] bbox padded=${padded.map(n=>n.toFixed(3)).join(",")}`);
  
    const res = await ingestOSMForBBox(padded, { city: city.cityName, countryCode: city.countryCode });
    console.log(`[ingest] OSM: created=${res.created} linked=${res.linked} totalSeen=${res.total}`);
  
    await seedVolatileForNewListings(slug);
  
    console.log(`[ingest] done city=${slug}`);
    process.exit(0);
  }
  
  main();
  