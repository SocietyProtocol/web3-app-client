import { TokenBucketLimiter, ipSubnetKey } from "@/lib/rate-limit";

/**
 * The per-visitor budget of /api/graphql (src/app/api/graphql/route.ts): a
 * token bucket per visitor IP that holds `burst` requests and refills
 * `perSecond` of them a second.
 *
 * The default is far above what one person can use: a page view asks for at
 * most about sixty queries, so a burst of 600 covers ten page views in a row,
 * or several people behind one office or carrier NAT address, and the refill
 * of ten a second (600 a minute) gives a busy visitor the whole burst back
 * within a minute. It only stops floods from a single address. The
 * self-hosted graph-node is protected separately, by the query gateway's cap
 * on requests in flight and its queue.
 */
export const GRAPHQL_RATE_LIMIT_DEFAULTS = { burst: 600, perSecond: 10 } as const;

/** Accepted values; anything outside keeps the default. */
export const GRAPHQL_RATE_LIMIT_BOUNDS = {
  burst: { min: 1, max: 100_000 },
  perSecond: { min: 1, max: 10_000 },
} as const;

export type GraphqlRateLimitBudget = { burst: number; perSecond: number };

function readBound(
  name: string,
  value: string | undefined,
  fallback: number,
  { min, max }: { min: number; max: number },
  warn: (message: string) => void,
) {
  if (value === undefined || value.trim() === "") return fallback;
  const trimmed = value.trim();
  const parsed = Number(trimmed);
  if (/^\d+$/.test(trimmed) && Number.isSafeInteger(parsed) && parsed >= min && parsed <= max) {
    return parsed;
  }
  warn(`[api/graphql] ${name} must be a whole number from ${min} to ${max}; using the default ${fallback}`);
  return fallback;
}

/**
 * The budget from the environment:
 *   GRAPHQL_RATE_LIMIT_BURST       requests a visitor can send at once (default 600, 1 to 100000)
 *   GRAPHQL_RATE_LIMIT_PER_SECOND  requests a second the bucket refills (default 10, 1 to 10000)
 * A value that is not a whole number in range keeps the default, with a warning.
 */
export function graphqlRateLimitFromEnv(
  env: Record<string, string | undefined> = process.env,
  warn: (message: string) => void = console.warn,
): GraphqlRateLimitBudget {
  return {
    burst: readBound(
      "GRAPHQL_RATE_LIMIT_BURST",
      env.GRAPHQL_RATE_LIMIT_BURST,
      GRAPHQL_RATE_LIMIT_DEFAULTS.burst,
      GRAPHQL_RATE_LIMIT_BOUNDS.burst,
      warn,
    ),
    perSecond: readBound(
      "GRAPHQL_RATE_LIMIT_PER_SECOND",
      env.GRAPHQL_RATE_LIMIT_PER_SECOND,
      GRAPHQL_RATE_LIMIT_DEFAULTS.perSecond,
      GRAPHQL_RATE_LIMIT_BOUNDS.perSecond,
      warn,
    ),
  };
}

/** The bucket's refill period for TokenBucketLimiter: the time to refill the whole burst. */
export function graphqlRefillMs({ burst, perSecond }: GraphqlRateLimitBudget) {
  return (burst * 1_000) / perSecond;
}

/** Retry-After for a refused visitor: whole seconds until their next token, at least one. */
export function graphqlRetryAfterSeconds(msUntilToken: number) {
  return Math.max(1, Math.ceil(msUntilToken / 1_000));
}

let limiter: { budget: GraphqlRateLimitBudget; buckets: TokenBucketLimiter } | undefined;

/**
 * The route's limiter, built on first use from the environment. Bounded by
 * TokenBucketLimiter's maxKeys, so one entry per visitor IP cannot grow
 * without limit on a long-running process. Per process only: a restart or
 * deploy resets every count.
 */
function graphqlLimiter() {
  if (!limiter) {
    const budget = graphqlRateLimitFromEnv();
    limiter = { budget, buckets: new TokenBucketLimiter(budget.burst, graphqlRefillMs(budget)) };
  }
  return limiter;
}

/**
 * Spends one request of this visitor's budget. Returns undefined when it is
 * served, or the Retry-After in seconds when it is refused.
 */
export function takeGraphqlRequest(ip: string, now = Date.now()): number | undefined {
  const { buckets } = graphqlLimiter();
  const visitor = ipSubnetKey(ip) ?? ip;
  if (buckets.take(visitor, now)) return undefined;
  return graphqlRetryAfterSeconds(buckets.msUntilToken(visitor, now));
}

/** The budget in force, for logs and tests. */
export function graphqlRateLimitBudget() {
  return graphqlLimiter().budget;
}

/** Forgets every count and re-reads the environment on next use (tests). */
export function resetGraphqlRateLimit() {
  limiter = undefined;
}
