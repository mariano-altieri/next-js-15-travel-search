import { redis } from "@/lib/redis";

/** Record that this cache key belongs to these tags */
export async function registerKeyTags(key: string, tags: string[]) {
  if (!tags.length) return;
  const pipeline = redis.pipeline();
  for (const t of tags) pipeline.sadd(tagKey(t), key);
  await pipeline.exec();
}

/** Remove all keys associated with the given tags */
export async function evictByTags(tags: string[]) {
  if (!tags.length) return 0;
  let removed = 0;
  for (const t of tags) {
    const setKey = tagKey(t);
    const members = await redis.smembers(setKey);
    if (members.length) {
      const pipe = redis.pipeline();
      pipe.del(...members);
      pipe.del(setKey);
      await pipe.exec();
      removed += members.length;
    }
  }
  return removed;
}

export function tagKey(tag: string) { return `tag:${tag}`; }
