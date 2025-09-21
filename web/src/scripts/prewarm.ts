// Run: bun run scripts/prewarm.ts
// Tip: put this behind a cron (every 10 minutes) with your process manager.

const BASE = process.env.PREWARM_BASE_URL ?? "http://localhost:3000";
const DEST = process.env.PREWARM_DEST ?? "city:miami-us";
const CITY = "Miami prewarm";

function fmt(d: Date) { return d.toISOString().slice(0,10); }
function add(d: Date, days: number) { const x = new Date(d); x.setUTCDate(x.getUTCDate()+days); return x; }

// find “this weekend” and “next weekend” 7-night windows (Fri→Fri)
function weekendRanges(now = new Date()) {
  const day = now.getUTCDay(); // 0..6 Sun..Sat
  const friOffset = (5 - day + 7) % 7; // days until Friday
  const thisFri = add(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())), friOffset);
  const nextFri = add(thisFri, 7);
  return [
    `${fmt(thisFri)}..${fmt(add(thisFri, 7))}`,
    `${fmt(nextFri)}..${fmt(add(nextFri, 7))}`,
  ];
}

async function hit(path: string) {
  const url = `${BASE}${path}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

async function prewarm() {
  const ranges = weekendRanges();
  console.log(`[prewarm] ${CITY}: ${ranges.join(" ; ")}`);

  for (const dates of ranges) {
    // 1) search+meta (build tiles + search set)
    const q = new URLSearchParams({
      dest: DEST,
      dates,
      guests: "2",
      sort: "relevance",
      page: "1",
      size: "24",
      "filters.propertyType": "RESORT,HOTEL",
      "filters.amenities": "WIFI,POOL",
    });
    const sr = await hit(`/api/search+meta?${q.toString()}`);
    const ids: string[] = sr.ids ?? [];

    // 2) warm availability (range) and price (check-in)
    if (ids.length) {
      await hit(`/api/availability?ids=${ids.join(",")}&dates=${dates}`);
      const checkIn = dates.split("..")[0];
      await hit(`/api/price?ids=${ids.join(",")}&date=${checkIn}&cur=USD`);
    }
  }
  console.log(`[prewarm] done`);
}

prewarm().catch(e => { console.error(e); process.exit(1); });
