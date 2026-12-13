import { Injectable } from "@nestjs/common";
import type { ThrottlerStorage } from "@nestjs/throttler";

// Keys kept at most; a full store takes a few tens of MB.
export const MAX_KEYS = 50_000;

type HitCount = Awaited<ReturnType<ThrottlerStorage["increment"]>>;

/**
 * Counts hits per key in a sliding window, in this process's memory.
 * Refused hits are not counted, so going on past a limit never extends it.
 * When full, it forgets the key used longest ago.
 */
@Injectable()
export class BoundedThrottlerStorage implements ThrottlerStorage {
  // When each key's hits expire, oldest first; the key used longest ago comes first.
  private readonly hits = new Map<string, number[]>();

  increment(key: string, ttl: number, limit: number): Promise<HitCount> {
    const now = Date.now();
    const live = (this.hits.get(key) ?? []).filter((expiry) => expiry > now);
    const isBlocked = live.length >= limit;
    if (!isBlocked) live.push(now + ttl);

    this.hits.delete(key);
    this.hits.set(key, live);
    if (this.hits.size > MAX_KEYS) {
      this.hits.delete(this.hits.keys().next().value!);
    }

    const secondsLeft = Math.ceil(((live[0] ?? now + ttl) - now) / 1000);
    return Promise.resolve({
      totalHits: live.length,
      timeToExpire: secondsLeft,
      isBlocked,
      timeToBlockExpire: isBlocked ? secondsLeft : 0,
    });
  }

  get size(): number {
    return this.hits.size;
  }

  clear(): void {
    this.hits.clear();
  }
}
