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

export function DebugDrawer({ traceId, onClose }: { traceId?: string | null; onClose?: () => void }) {
  console.log("DebugDrawer", traceId);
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

  return (
    <div className="fixed right-4 bottom-4 w-[420px] max-h-[70vh] overflow-auto rounded-2xl border shadow bg-white text-black">
      <div className="px-4 py-3 border-b flex items-center gap-2">
        <strong className="text-sm">Debug</strong>
        <span className="text-xs opacity-60 ml-auto">{trace?.id}</span>
        <button className="text-xs px-2 py-1 border rounded" onClick={()=>{ setOpen(false); onClose?.(); }}>Close</button>
      </div>
      {!trace && (
        <div className="p-4 text-sm opacity-70">Loading trace…</div>
      )}
      {trace && (
        <div className="p-3 space-y-3 text-sm">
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
              <thead><tr className="text-left"><th>Name</th><th>Δ (ms)</th><th>Data</th></tr></thead>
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
