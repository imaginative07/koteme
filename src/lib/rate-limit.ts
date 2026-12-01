// Fixed-window limiter kept in process memory. Good for one server instance; move to Redis/DB
// before running several instances (noted in docs/architecture/11-authentication.md).
const buckets = new Map<string, { count: number; resetAt: number }>();
let nextSweep = 0;

/** Drops expired buckets at most once a minute, so many one-off keys cannot grow memory forever. */
function sweep(now: number) {
  if (now < nextSweep) return;
  nextSweep = now + 60_000;
  for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
}

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  sweep(now);
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}

export function resetRateLimits(): void {
  buckets.clear();
}
