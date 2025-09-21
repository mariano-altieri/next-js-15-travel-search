/* eslint-disable @typescript-eslint/no-explicit-any */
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

const TRACES = new Map<string, Trace>(); // ephemeral in-memory
const ORDER: string[] = [];               // recency list
const TTL_MS = 10 * 60 * 1000;
const MAX = 200;

function sweep() {
  const now = Date.now();
  for (const id of [...ORDER]) {
    const t = TRACES.get(id);
    if (!t || (t.endedAt ?? now) + TTL_MS < now) {
      TRACES.delete(id);
      const idx = ORDER.indexOf(id);
      if (idx >= 0) ORDER.splice(idx, 1);
    }
  }
}

export function startTrace(route: string, query?: Record<string, any>) {
  sweep();
  const id = randomUUID();
  const trace: Trace = { id, startedAt: Date.now(), route, query, fields: {}, spans: [] };
  TRACES.set(id, trace);
  ORDER.unshift(id);
  if (ORDER.length > MAX) {
    const drop = ORDER.pop();
    if (drop) TRACES.delete(drop);
  }
  return id;
}

export function span<T>(id: string, name: string, fn: () => Promise<T> | T, data?: Record<string, any>): Promise<T> | T {
  const t = TRACES.get(id); if (!t) return fn();
  const s: Span = { name, start: performance.now(), data };
  t.spans.push(s);
  const done = (v: T) => { s.end = performance.now(); return v; };
  const fail = (e: any) => { s.end = performance.now(); s.data = { ...(s.data||{}), error: String(e?.message || e) }; throw e; };
  const ret = fn();
  return (ret instanceof Promise) ? ret.then(done, fail) : done(ret);
}

export function setField(id: string, key: string, value: any) {
  const t = TRACES.get(id); if (!t) return;
  t.fields[key] = value;
}

export function endTrace(id: string) {
  const t = TRACES.get(id); if (!t) return;
  t.endedAt = Date.now();
}

export function getTrace(id: string) {
  return TRACES.get(id) || null;
}
