import Redis from "ioredis";

const g = globalThis as { __redis?: Redis };
export const redis: Redis =
  g.__redis ?? new Redis(process.env.REDIS_URL!, { lazyConnect: false });

if (process.env.NODE_ENV !== "production") g.__redis = redis;

// Soft-TTL wrapper: { payload, ts }
export async function cacheGet<T=unknown>(key: string): Promise<{payload:T, ts:number}|null> {
  const raw = await redis.get(key);
  return raw ? JSON.parse(raw) : null;
}
export async function cacheSet(key: string, payload: unknown, ttlSec: number) {
  await redis.set(key, JSON.stringify({ payload, ts: Date.now() }), "EX", ttlSec);
}

// naive single flight: 1 inflight per key
const inflight = new Map<string, Promise<unknown>>();
export async function singleflight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  if (inflight.has(key)) return inflight.get(key)! as Promise<T>;
  const p = fn().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}
