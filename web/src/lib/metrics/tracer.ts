/* eslint-disable @typescript-eslint/no-explicit-any */
// src/lib/metrics/tracer.ts
import { randomUUID } from "crypto";

type Span = { name: string; start: number; end?: number; data?: Record<string, any> };
export type Trace = {
  id: string;
  startedAt: number;
  endedAt?: number;
  route: string;
  query?: Record<string, any>;
  fields: Record<string, any>;
  spans: Span[];
};

type Store = {
  TRACES: Map<string, Trace>;
  ORDER: string[];
  TTL_MS: number;
  MAX: number;
};

const g = globalThis as any;
if (!g.__TRACE_STORE__) {
  g.__TRACE_STORE__ = {
    TRACES: new Map<string, Trace>(),
    ORDER: [],
    TTL_MS: 10 * 60 * 1000,
    MAX: 200,
  } as Store;
}
const STORE: Store = g.__TRACE_STORE__;

function sweep() {
  const now = Date.now();
  for (const id of [...STORE.ORDER]) {
    const t = STORE.TRACES.get(id);
    if (!t || (t.endedAt ?? now) + STORE.TTL_MS < now) {
      STORE.TRACES.delete(id);
      const idx = STORE.ORDER.indexOf(id);
      if (idx >= 0) STORE.ORDER.splice(idx, 1);
    }
  }
}

export function startTrace(route: string, query?: Record<string, any>) {
  sweep();
  const id = randomUUID();
  const trace: Trace = { id, startedAt: Date.now(), route, query, fields: {}, spans: [] };
  STORE.TRACES.set(id, trace);
  STORE.ORDER.unshift(id);
  if (STORE.ORDER.length > STORE.MAX) {
    const drop = STORE.ORDER.pop();
    if (drop) STORE.TRACES.delete(drop);
  }
  return id;
}

export function span<T>(id: string, name: string, fn: () => Promise<T> | T, data?: Record<string, any>): Promise<T> | T {
  const t = STORE.TRACES.get(id);
  if (!t) return fn();
  const s: Span = { name, start: performance.now(), data };
  t.spans.push(s);
  const done = (v: T) => { s.end = performance.now(); return v; };
  const fail = (e: any) => { s.end = performance.now(); s.data = { ...(s.data||{}), error: String(e?.message || e) }; throw e; };
  const ret = fn();
  return (ret instanceof Promise) ? ret.then(done, fail) : done(ret);
}

export function setField(id: string, key: string, value: any) {
  const t = STORE.TRACES.get(id);
  if (t) t.fields[key] = value;
}

export function endTrace(id: string) {
  const t = STORE.TRACES.get(id);
  if (t) t.endedAt = Date.now();
}

export function getTrace(id: string) {
  return STORE.TRACES.get(id) || null;
}

// (optional) for a list view later
export function listTraces(limit = 20) {
  return STORE.ORDER.slice(0, limit).map(id => STORE.TRACES.get(id)).filter(Boolean) as Trace[];
}
