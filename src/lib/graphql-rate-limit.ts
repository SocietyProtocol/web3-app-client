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
 * appended; the first is whatever the client sent. x-real-ip is not used:
 * our proxy does not set it, so it would be whatever the client sent and
 * would let a client pick a fresh bucket on every request.
 */
export function clientIp(headers: Headers) {
  const cloudflare = headers.get("cf-connecting-ip")?.trim();
  const forwarded = headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  return cloudflare || forwarded || "unknown";
}

/**
 * The per-visitor budget for /api/graphql. One page view sends at most about
 * 60 queries, so a burst of 600 covers ten quick page views in a row, or a
 * few people sharing one office or NAT address, and 10 a second (600 a
 * minute) refills it within a minute. This guards against floods from one
 * address; graph-node itself is protected by the query gateway's in-flight
 * cap (a queue in front of that cap is pending in the subgraph repo).
 */
export const DEFAULT_GRAPHQL_RATE_LIMIT_BURST = 600;
export const DEFAULT_GRAPHQL_RATE_LIMIT_PER_SECOND = 10;

const BURST_BOUNDS = { min: 1, max: 100_000 };
const PER_SECOND_BOUNDS = { min: 1, max: 10_000 };

export interface GraphqlRateLimitConfig {
  /** Requests a visitor may send at once. */
  burst: number;
  /** Requests a second the bucket refills by. */
  perSecond: number;
  /** Time for an empty bucket to refill completely. */
  refillMs: number;
  /** Seconds a refused visitor waits for the next token, at least 1. */
  retryAfterSeconds: number;
}

function boundedInteger(
  name: string,
  raw: string | undefined,
  fallback: number,
  bounds: { min: number; max: number },
  warn: (message: string) => void,
) {
  const value = raw?.trim();
  if (!value) return fallback;
  if (/^\d+$/.test(value)) {
    const parsed = Number(value);
    if (parsed >= bounds.min && parsed <= bounds.max) return parsed;
  }
  warn(
    `[api/graphql] ${name} must be a whole number from ${bounds.min} to ${bounds.max}; using ${fallback}`,
  );
  return fallback;
}

/**
 * Reads GRAPHQL_RATE_LIMIT_BURST and GRAPHQL_RATE_LIMIT_PER_SECOND. A missing
 * value uses the default; an invalid one is logged and uses the default, so
 * a typo in the env file cannot take the route down or switch the limit off.
 */
export function graphqlRateLimitConfig(
  env: Record<string, string | undefined> = process.env,
  warn: (message: string) => void = console.warn,
): GraphqlRateLimitConfig {
  const burst = boundedInteger(
    "GRAPHQL_RATE_LIMIT_BURST",
    env.GRAPHQL_RATE_LIMIT_BURST,
    DEFAULT_GRAPHQL_RATE_LIMIT_BURST,
    BURST_BOUNDS,
    warn,
  );
  const perSecond = boundedInteger(
    "GRAPHQL_RATE_LIMIT_PER_SECOND",
    env.GRAPHQL_RATE_LIMIT_PER_SECOND,
    DEFAULT_GRAPHQL_RATE_LIMIT_PER_SECOND,
    PER_SECOND_BOUNDS,
    warn,
  );
  return {
    burst,
    perSecond,
    refillMs: (burst * 1000) / perSecond,
    retryAfterSeconds: Math.max(1, Math.ceil(1 / perSecond)),
  };
}
