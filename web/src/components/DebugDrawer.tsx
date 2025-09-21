/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";
import { useEffect, useState } from "react";

type Span = { name: string; start: number; end?: number; data?: Record<string, any> };
type Trace = {
  id: string;
  startedAt: number;
  endedAt?: number;
  route: string;
  query?: Record<string, any>;
  fields: Record<string, any>;
  spans: Span[];
};

export function DebugDrawer({
  traceId, edge, onClose,
}: { traceId?: string | null; edge?: string | null; onClose?: () => void }) {
  const [trace, setTrace] = useState<Trace | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!traceId) return;
    setOpen(true);
    fetch(`/api/debug/trace?id=${encodeURIComponent(traceId)}`)
      .then(r => r.ok ? r.json() : Promise.reject(r))
      .then(json => setTrace(json.trace))
      .catch(() => setTrace(null));
  }, [traceId]);

  if (!open) return null;

  const ms = (n?: number) => n?.toFixed?.(1);

  // ---- derive nice cache/DB summaries from fields ----
  const F = trace?.fields ?? {};
  const prov = F["cache.provider"] as { hit?: number; miss?: number } | undefined;
  const tiles = F["cache.tiles"] as { hit?: number; miss?: number } | undefined;
  const vol   = F["cache.volatile"] as { hit?: number; miss?: number } | undefined;
  const dbm   = F["db.metrics"] as { queries?: number; timeMs?: number; models?: Record<string, number> } | undefined;

  const Badge = ({ label, value, tone = "gray" }:{
    label: string; value: string; tone?: "gray"|"green"|"red"|"blue";
  }) => (
    <span className={`text-xs px-2 py-0.5 rounded border mr-2 mb-1 inline-block
      ${tone === "green" ? "bg-emerald-50 border-emerald-300 text-emerald-800" :
        tone === "red" ? "bg-rose-50 border-rose-300 text-rose-800" :
        tone === "blue" ? "bg-sky-50 border-sky-300 text-sky-800" :
        "bg-gray-50 border-gray-300 text-gray-800"}`}>
      <strong>{label}:</strong> {value}
    </span>
  );

  const hm = (x?: {hit?: number; miss?: number}) => x ? `${x.hit ?? 0} hit / ${x.miss ?? 0} miss` : "—";

  return (
    <div className="fixed right-4 bottom-4 w-[420px] max-h-[70vh] overflow-auto rounded-2xl border shadow bg-white text-black">
      <div className="px-4 py-3 border-b flex items-center gap-2">
        <strong className="text-sm">Debug</strong>
        {edge && <span className="text-xs px-2 py-0.5 rounded bg-gray-100 border ml-2">edge: {edge}</span>}
        <span className="text-xs opacity-60 ml-auto">{trace?.id}</span>
        <button className="text-xs px-2 py-1 border rounded" onClick={()=>{ setOpen(false); onClose?.(); }}>Close</button>
      </div>

      {!trace && <div className="p-4 text-sm opacity-70">Loading trace…</div>}

      {trace && (
        <div className="p-3 space-y-3 text-sm">

          {/* NEW: Layers summary */}
          <div>
            <div className="font-medium">Layers</div>
            <div className="mt-1 flex flex-wrap">
              <Badge label="Edge" value={edge ?? "—"} />
              <Badge label="Provider cache" value={hm(prov)} tone={(prov?.hit ?? 0) > 0 ? "green" : "gray"} />
              <Badge label="Tile cache" value={hm(tiles)} tone={(tiles?.hit ?? 0) > 0 ? "green" : "gray"} />
              <Badge label="Volatile cache" value={hm(vol)} tone={(vol?.hit ?? 0) > 0 ? "green" : "gray"} />
              <Badge label="DB" value={`${dbm?.queries ?? 0} q / ${ms(dbm?.timeMs) ?? "0.0"} ms`} tone={(dbm?.queries ?? 0) > 0 ? "blue" : "gray"} />
            </div>
          </div>

          <div>
            <div className="font-medium">Route</div>
            <div className="text-xs opacity-70">{trace.route}</div>
          </div>

          <div>
            <div className="font-medium">Query</div>
            <pre className="text-xs bg-gray-50 rounded p-2 overflow-auto">{JSON.stringify(trace.query, null, 2)}</pre>
          </div>

          <div>
            <div className="font-medium">Fields</div>
            <pre className="text-xs bg-gray-50 rounded p-2 overflow-auto">{JSON.stringify(trace.fields, null, 2)}</pre>
          </div>

          <div>
            <div className="font-medium">Spans</div>
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left"><th>Name</th><th>Δ (ms)</th><th>Data</th></tr>
              </thead>
              <tbody>
                {trace.spans.map((s, i)=>(
                  <tr key={i} className="border-t">
                    <td className="py-1">{s.name}</td>
                    <td>{s.end ? ms(s.end - s.start) : "-"}</td>
                    <td><code className="opacity-70">{s.data ? JSON.stringify(s.data) : ""}</code></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

        </div>
      )}
    </div>
  );
}
