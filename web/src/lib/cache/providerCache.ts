/* eslint-disable @typescript-eslint/no-explicit-any */
import { redis } from "@/lib/redis";
import { setField } from "@/lib/metrics/tracer";
import { getTraceId } from "@/lib/metrics/als";

function bump(layer: string, hit: boolean, key: string) {
  const traceId = getTraceId();
  if (!traceId) return;
  const name = `cache.${layer}`;
  const cur = (global as any)[name] ?? { hit: 0, miss: 0, keys: [] as string[] };
  if (hit) cur.hit++; else cur.miss++;
  if (cur.keys.length < 30) cur.keys.push(key);
  (global as any)[name] = cur;
  setField(traceId, name, cur);
}

export async function providerCacheGet<T=unknown>(key: string, traceId?: string): Promise<T | null> {
  const raw = await redis.get(key);
  bump("provider", !!raw, key);
  if (traceId) {
    const f = `cache.provider`;
    const cur = (global as any)[f] ?? { hit:0, miss:0, keys:[] };
    if (raw) cur.hit++; else cur.miss++;
    if (cur.keys.length < 30) cur.keys.push(key);
    (global as any)[f] = cur;
    setField(traceId, f, cur);
  }
  return raw ? (JSON.parse(raw) as T) : null;
}

export async function providerCacheSet(key: string, payload: unknown, ttlSec: number, traceId?: string) {
  await redis.set(key, JSON.stringify(payload), "EX", ttlSec);
  bump("provider", true, key);
  if (traceId) {
    const f = `cache.provider.sets`;
    const cur = (global as any)[f] ?? [];
    if (cur.length < 30) cur.push({ key, ttlSec });
    (global as any)[f] = cur;
    setField(traceId, f, cur);
  }
}
