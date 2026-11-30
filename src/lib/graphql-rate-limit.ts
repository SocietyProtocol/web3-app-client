/**
 * Per-visitor rate limiting for /api/graphql.
 *
 * Same limiter and client-IP rule as src/lib/aa/rate-limit.ts on staging
 * (TokenBucketLimiter, clientIp), trimmed to what the GraphQL route needs.
 * Once that module reaches main, the route can import from it and this file
 * can go.
 *
 * Per process only: each server process keeps its own counts, and a restart
 * or deploy resets them.
 */
export class TokenBucketLimiter {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();

  constructor(
    private readonly capacity: number,
    private readonly refillMs: number,
    private readonly maxKeys = 10_000,
  ) {}

  private tokens(key: string, now: number) {
    const bucket = this.buckets.get(key);
    if (!bucket) return this.capacity;
    const perMs = this.capacity / this.refillMs;
    return Math.min(this.capacity, bucket.tokens + (now - bucket.at) * perMs);
  }

  /** Takes one token for key. Returns false when the bucket is empty. */
  take(key: string, now = Date.now()) {
    const bucket = this.buckets.get(key);
    const tokens = this.tokens(key, now);
    if (tokens < 1) {
      this.buckets.set(key, { tokens, at: now });
      return false;
    }
    if (!bucket && this.buckets.size >= this.maxKeys && !this.makeRoom(now)) {
      return false;
    }
    this.buckets.set(key, { tokens: tokens - 1, at: now });
    return true;
  }

  /**
   * Frees a slot without forgetting a limited key: drops buckets that have
   * fully refilled, then the fullest one left. A bucket under one token is
   * never evicted, so flooding new keys cannot reset an exhausted quota.
   * Returns false (refuse the new key) when every bucket is exhausted.
   */
  private makeRoom(now: number) {
    const perMs = this.capacity / this.refillMs;
    let fullestKey: string | undefined;
    let fullest = 1;
    for (const [key, bucket] of this.buckets) {
      const tokens = bucket.tokens + (now - bucket.at) * perMs;
      if (tokens >= this.capacity) {
        this.buckets.delete(key);
      } else if (tokens >= fullest) {
        fullest = tokens;
        fullestKey = key;
      }
    }
    if (this.buckets.size < this.maxKeys) return true;
    if (fullestKey === undefined) return false;
    this.buckets.delete(fullestKey);
    return true;
  }

  reset() {
    this.buckets.clear();
  }
}

/**
 * The visitor's IP as Cloudflare reports it. Behind Cloudflare and Caddy the
 * first x-forwarded-for hop is the Cloudflare edge, so it would put every
 * visitor on that edge in one bucket. The last hop is the one our own proxy
 * appended; the first is whatever the client sent.
 */
export function clientIp(headers: Headers) {
  const cloudflare = headers.get("cf-connecting-ip")?.trim();
  const forwarded = headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  return cloudflare || headers.get("x-real-ip")?.trim() || forwarded || "unknown";
}
