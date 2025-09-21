/* eslint-disable @typescript-eslint/no-explicit-any */
import { redis } from "@/lib/redis";
import { setField } from "@/lib/metrics/tracer";

export async function providerCacheGet<T=unknown>(key: string, traceId?: string): Promise<T | null> {
  const raw = await redis.get(key);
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
  if (traceId) {
    const f = `cache.provider.sets`;
    const cur = (global as any)[f] ?? [];
    if (cur.length < 30) cur.push({ key, ttlSec });
    (global as any)[f] = cur;
    setField(traceId, f, cur);
  }
}
