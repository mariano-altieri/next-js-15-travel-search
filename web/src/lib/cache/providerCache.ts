import { redis } from "@/lib/redis";

export async function providerCacheGet<T=unknown>(key: string): Promise<T | null> {
  const raw = await redis.get(key);
  return raw ? (JSON.parse(raw) as T) : null;
}
export async function providerCacheSet(key: string, payload: unknown, ttlSec: number) {
  await redis.set(key, JSON.stringify(payload), "EX", ttlSec);
}
