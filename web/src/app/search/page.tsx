/* eslint-disable @typescript-eslint/no-explicit-any */
'use client';

import { DebugDrawer } from '@/components/DebugDrawer';
import { useEffect, useMemo, useState } from 'react';

type MetaItem = {
  id: string; name: string; location: string;
  propertyType: string; rating: number | null;
  photo: string | null; amenities: string[];
};
type JobStatus = { state: "idle" | "running" | "done" | "error"; message?: string };

type SearchOK = {
  ok: true;
  ingestQueued?: boolean;   // NEW
  job?: JobStatus;          // NEW
  cohortKey: string;
  weekBuckets: string[];
  guestBucket: string;
  filters: Record<string, string>;
  sort: string;
  tiles: { precision: number; count: number };
  total: number;
  page: number;
  size: number;
  nextPage: number | null;
  ids: string[];
  meta: MetaItem[];
};

type SearchResponse = SearchOK | { ok: false; error: string };
type SortOpt = "relevance" | "price_asc" | "price_desc";

function qs(params: Record<string, string | number | undefined>) {
  const usp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => { if (v !== undefined && v !== null) usp.set(k, String(v)); });
  return usp.toString();
}

type Enriched = { availableNights?: number; minPriceCents?: number | null };

export default function SearchPage() {
  const [dest, setDest] = useState('city:miami-us');
  const [dates, setDates] = useState('2025-10-17..2025-10-24');
  const [guests, setGuests] = useState(2);
  const [amenPools, setAmenPools] = useState(false);
  const [amenWifi, setAmenWifi] = useState(false);
  const [propTypes, setPropTypes] = useState<string[]>(['RESORT', 'HOTEL']);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(12);
  const [sort, setSort] = useState<SortOpt>("relevance");
  const [retryCount, setRetryCount] = useState(0);
  const [traceId, setTraceId] = useState<string | null>(null);
  const [edgeCacheStatus, setEdgeCacheStatus] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [res, setRes] = useState<SearchResponse | null>(null);
  const [enrich, setEnrich] = useState<Record<string, Enriched>>({});

  const filterQuery = useMemo(() => {
    const f = new URLSearchParams();
    const amens = [amenPools ? 'POOL' : null, amenWifi ? 'WIFI' : null].filter(Boolean).join(',');
    if (amens) f.set('filters.amenities', amens);
    if (propTypes.length) f.set('filters.propertyType', propTypes.join(','));
    return f.toString();
  }, [amenPools, amenWifi, propTypes]);

  async function runSearch(newPage?: number) {
    setTraceId(null);
    setRetryCount(0);
    setLoading(true);
    setEnrich({});
  
    try {
      const q = qs({ dest, dates, guests, page: newPage ?? page, size, sort });
      const url = `/api/search+meta?${q}${filterQuery ? `&${filterQuery}` : ""}`;
  
      const r = await fetch(url, { headers: { "x-debug": "1" } });
      const tid = r.headers.get("X-Trace-Id");
      if (tid) setTraceId(tid);

      // capture edge cache header hints
      const edge = r.headers.get("X-Vercel-Cache")
      ?? r.headers.get("CF-Cache-Status")
      ?? r.headers.get("X-Cache")
      ?? null;
      setEdgeCacheStatus(edge);
  
      const data = (await r.json()) as SearchResponse;
      setRes(data);
  
      if ("ok" in data && data.ok && data.ids?.length) {
        startEnrichmentSSE(data.ids);
      }
    } catch (e) {
      setRes({ ok: false, error: e instanceof Error ? e.message : "Request failed" } as any);
    } finally {
      setLoading(false);
    }
  }
  

  function startEnrichmentSSE(ids: string[]) {
    if (!ids.length) return;
    const es = new EventSource(`/api/enrich?ids=${ids.join(",")}&dates=${dates}&cur=USD`);
    let priceCount = 0;

    es.onmessage = (ev) => {
      const m = JSON.parse(ev.data) as { id: string; availNights: number; minPriceCents: number | null; nights: number };
      setEnrich(prev => {
        const next = { ...prev, [m.id]: { ...(prev[m.id] || {}), availableNights: m.availNights, minPriceCents: m.minPriceCents } };
        return next;
      });
      if (m.minPriceCents != null) priceCount++;
      // once-only reorder by price if user chose it and we have most prices
      const threshold = Math.ceil(ids.length * 0.8);
      if (('ok' in (res || {}) && (res as any).ok) && (sort === "price_asc" || sort === "price_desc") && priceCount >= Math.min(ids.length, threshold)) {
        setRes((curr) => {
          if (!curr || !('ok' in curr) || !curr.ok) return curr;
          const dir = sort === "price_asc" ? 1 : -1;
          const metaSorted = [...curr.meta].sort((a, b) => {
            const pa = (enrich[a.id]?.minPriceCents ?? Number.MAX_SAFE_INTEGER);
            const pb = (enrich[b.id]?.minPriceCents ?? Number.MAX_SAFE_INTEGER);
            return (pa - pb) * dir;
          });
          return { ...curr, meta: metaSorted };
        });
        es.close();
      }
    };
    es.addEventListener("done", () => es.close());
    es.addEventListener("error", () => es.close());
  }

  const items = ('ok' in (res || {}) && (res as any).ok) ? (res as any).meta as MetaItem[] : [];
  const nights = useMemo(() => {
    const [a, b] = dates.split('..'); return Math.max(1, (new Date(b).getTime() - new Date(a).getTime()) / 86400000);
  }, [dates]);

  useEffect(() => {
    const data = (res && 'ok' in res && res.ok) ? (res as SearchOK) : null;
    if (!data) return;
  
    if (data.ingestQueued && data.total === 0) {
      if (data.job?.state === "done") return; // stop retrying; nothing found
      if (retryCount < 6) {
        const t = setTimeout(() => { setRetryCount(c => c + 1); runSearch(page); }, 5000);
        return () => clearTimeout(t);
      }
    }
  }, [res, retryCount, page]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-4">
      <h1 className="text-2xl font-semibold">Search (POC)</h1>
      <DebugDrawer traceId={traceId} edge={edgeCacheStatus} onClose={() => setTraceId(null)} />

      {res && 'ok' in res && (res as any).ok && (res as SearchOK).ingestQueued && (res as SearchOK).total === 0 && (
        <div className="rounded border border-amber-300 bg-amber-50 text-amber-800 px-3 py-2 text-sm flex items-center gap-2">
          <span>Fetching city data from OpenStreetMap…</span>
          { (res as SearchOK).job?.state && <span className="ml-auto">status: {(res as SearchOK).job!.state}</span> }
          <span className="opacity-70">attempt {retryCount + 1}/6</span>
          <button
            className="ml-2 px-2 py-1 rounded border"
            onClick={() => { setRetryCount(0); runSearch(page); }}
          >
            Retry now
          </button>
        </div>
      )}

      {res && res.ok && res.ingestQueued && res.total === 0 && res.job?.state === "done" && (
        <div className="rounded border border-gray-300 bg-gray-50 text-gray-800 px-3 py-2 text-sm">
          No places found for this city bbox yet. Try widening the search or a nearby city.
        </div>
      )}

      {/* form */}
      <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
        <label className="flex flex-col gap-1">
          <span>Destination</span>
          <input value={dest} onChange={(e) => setDest(e.target.value)} placeholder="city:miami-us | ll:lat,lon | bbox:..." />
        </label>
        <label className="flex flex-col gap-1">
          <span>Dates (YYYY-MM-DD..YYYY-MM-DD)</span>
          <input value={dates} onChange={(e) => setDates(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1">
          <span>Guests</span>
          <input type="number" min={1} max={16} value={guests} onChange={(e) => setGuests(parseInt(e.target.value || '1', 10))} />
        </label>
        <label className="flex flex-col gap-1">
          <span>Sort</span>
          <select value={sort} onChange={(e)=> setSort(e.target.value as SortOpt)}>
            <option value="relevance">Relevance</option>
            <option value="price_asc">Price ↑</option>
            <option value="price_desc">Price ↓</option>
          </select>
        </label>
        <div className="flex items-end">
          <button
            className="px-4 py-2 rounded bg-black text-white disabled:opacity-60"
            onClick={() => { setPage(1); runSearch(1); }}
            disabled={loading}
          >
            {loading ? 'Searching…' : 'Search'}
          </button>
        </div>
      </div>

      {/* filters */}
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={amenPools} onChange={(e) => setAmenPools(e.target.checked)} />
          <span>Pool</span>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={amenWifi} onChange={(e) => setAmenWifi(e.target.checked)} />
          <span>Wi-Fi</span>
        </label>
        <label className="flex items-center gap-2">
          <span>Property Type:</span>
          <select
            multiple
            value={propTypes}
            onChange={(e) => setPropTypes(Array.from(e.target.selectedOptions).map(o => o.value))}
            className="min-w-[12rem]"
          >
            {["HOTEL","RESORT","APARTMENT","HOSTEL","VILLA","OTHER"].map(pt => (
              <option key={pt} value={pt}>{pt[0]+pt.slice(1).toLowerCase()}</option>
            ))}
          </select>
        </label>
        {'ok' in (res || {}) && (res as any).ok && (
          <div className="ml-auto text-sm text-gray-500">
            cohortKey: <code>{(res as any).cohortKey}</code> · weeks: {(res as any).weekBuckets.join(", ")} · total: {(res as any).total}
          </div>
        )}
      </div>

      {/* grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 min-h-[120px]">
        {loading && !items.length && <div className="opacity-70">Loading…</div>}
        {items.map((item) => {
          const e = enrich[item.id] || {};
          const price = e.minPriceCents != null ? `$${(e.minPriceCents / 100).toFixed(0)}` : '—';
          return (
            <div key={item.id} className="rounded border border-gray-200 overflow-hidden bg-white text-black">
              <div className="h-40 bg-gray-100 flex items-center justify-center">
                {item.photo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.photo} alt={item.name} className="w-full h-full object-cover" />
                ) : (
                  <span className="text-gray-500">No photo</span>
                )}
              </div>
              <div className="p-3 space-y-1">
                <div className="font-medium">{item.name}</div>
                <div className="text-sm text-gray-600">{item.location} · {item.propertyType}</div>
                <div className="text-xs text-gray-500">{item.amenities.slice(0,4).join(' · ')}</div>
                <div className="flex gap-3 text-sm pt-2">
                  <span title="available nights in range">Avail: <strong>{e.availableNights ?? '…'}</strong> / {nights}</span>
                  <span className="text-gray-400">|</span>
                  <span>From: <strong>{price}</strong>/night</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* pagination */}
      {'ok' in (res || {}) && (res as any).ok && (
        <div className="flex items-center justify-center gap-3">
          <button
            className="px-3 py-2 rounded border disabled:opacity-50"
            onClick={() => { const p = Math.max(1, (res as any).page - 1); setPage(p); runSearch(p); }}
            disabled={(res as any).page <= 1 || loading}
          >
            ◀ Prev
          </button>
          <div>Page {(res as any).page} / {Math.max(1, Math.ceil((res as any).total / (res as any).size))}</div>
          <button
            className="px-3 py-2 rounded border disabled:opacity-50"
            onClick={() => { const np = (res as any).nextPage ?? (res as any).page; if ((res as any).nextPage) { setPage(np); runSearch(np); } }}
            disabled={!(res as any).nextPage || loading}
          >
            Next ▶
          </button>
        </div>
      )}

      {res && 'ok' in res && !res.ok && <div className="text-red-600">Error: {res.error}</div>}
    </div>
  );
}
