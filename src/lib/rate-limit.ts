import { createHash } from "node:crypto";

// Fixed-window limiter kept in process memory. Good for one server instance; move to Redis/DB
// before running several instances (noted in docs/architecture/11-authentication.md).
/** Memory is bounded: long keys (they contain visitor input) are hashed and the number of keys is capped. */
const MAX_KEY = 200;
export const MAX_BUCKETS = 50_000;
const buckets = new Map<string, { count: number; resetAt: number }>();
let nextSweep = 0;

/** Drops expired buckets at most once a minute, so many one-off keys cannot grow memory forever. */
function sweep(now: number) {
  if (now < nextSweep) return;
  nextSweep = now + 60_000;
  for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
}

export function rateLimit(rawKey: string, limit: number, windowMs: number): boolean {
  const key = rawKey.length > MAX_KEY ? createHash("sha256").update(rawKey).digest("hex") : rawKey;
  const now = Date.now();
  sweep(now);
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    // Full (a flood of one-off keys): drop the oldest entry instead of growing.
    if (!bucket && buckets.size >= MAX_BUCKETS) buckets.delete(buckets.keys().next().value!);
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}

/** For tests. */
export const rateLimitSize = () => buckets.size;

export function resetRateLimits(): void {
  buckets.clear();
}
