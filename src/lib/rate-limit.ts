/**
 * Generic in-memory rate-limiting primitives shared across server routes
 * (/api/graphql, /ipfs/[cid], sponsorship routes).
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

  /** Whether take(key) would find a token, without spending it. */
  has(key: string, now = Date.now()) {
    return this.tokens(key, now) >= 1;
  }

  /**
   * Milliseconds until key has a whole token again: 0 when it has one now.
   * Read after a refused take() to tell the client when to come back.
   */
  msUntilToken(key: string, now = Date.now()) {
    const missing = 1 - this.tokens(key, now);
    return missing <= 0 ? 0 : Math.ceil(missing * (this.refillMs / this.capacity));
  }

  /** Gives back one token taken from key, up to the capacity. */
  give(key: string, now = Date.now()) {
    if (!this.buckets.has(key)) return;
    this.buckets.set(key, {
      tokens: Math.min(this.capacity, this.tokens(key, now) + 1),
      at: now,
    });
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
 * An allowance per visitor. One IPv6 customer often gets a whole /48, which
 * is 65,536 networks of the size ipSubnetKey counts as one visitor, so all
 * visitors of a /48 together also have an allowance: ten times that of one.
 */
export class VisitorLimiter {
  private readonly visitors: TokenBucketLimiter;
  private readonly networks: TokenBucketLimiter;

  constructor(capacity: number, refillMs: number) {
    this.visitors = new TokenBucketLimiter(capacity, refillMs);
    this.networks = new TokenBucketLimiter(capacity * 10, refillMs);
  }

  /** Takes one token. Returns 0 when there was one, or the milliseconds until there is. */
  take(ip: string, now = Date.now()) {
    const visitor = ipSubnetKey(ip) ?? ip;
    // First, so a refused network cannot fill the other store with new visitors.
    const network = ip.includes(":") ? ipSubnetKey(ip, 48) : undefined;
    if (network && !this.networks.take(network, now)) {
      return Math.max(1, this.networks.msUntilToken(network, now));
    }
    if (this.visitors.take(visitor, now)) return 0;
    if (network) this.networks.give(network, now);
    return Math.max(1, this.visitors.msUntilToken(visitor, now));
  }

  reset() {
    this.visitors.reset();
    this.networks.reset();
  }
}

/**
 * The visitor's IP as Cloudflare reports it. Behind Cloudflare and Caddy the
 * first x-forwarded-for hop is the Cloudflare edge, so it would put every
 * visitor on that edge in one bucket. The last hop is the one our own proxy
 * appended; the first is whatever the client sent. x-real-ip is only used as
 * a fallback when neither cf-connecting-ip nor x-forwarded-for is present.
 */
export function clientIp(headers: Headers) {
  const cloudflare = headers.get("cf-connecting-ip")?.trim();
  const forwarded = headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  const realIp = headers.get("x-real-ip")?.trim();
  return cloudflare || forwarded || realIp || "unknown";
}

/**
 * Normalizes a visitor IP into a rate-limit key. IPv4 addresses are kept as
 * is; IPv6 addresses are collapsed to their /64 prefix (the block one
 * subscriber usually gets), so rotating addresses inside it does not bypass
 * per-visitor limits; with `prefix` 48, to the larger block around it. Returns undefined for "unknown" (no client IP header
 * reached the app) so callers can avoid putting all unknown visitors in one
 * shared per-IP bucket.
 */
export function ipSubnetKey(ip: string, prefix: 48 | 64 = 64): string | undefined {
  if (ip === "unknown") return undefined;
  if (!ip.includes(":")) return ip;
  const [head, tail = ""] = ip.toLowerCase().split("::");
  const groups = head ? head.split(":") : [];
  // With "::", the groups before it are followed by zeros.
  if (ip.includes("::")) {
    const tailGroups = tail ? tail.split(":") : [];
    while (groups.length + tailGroups.length < 8) groups.push("0");
    groups.push(...tailGroups);
  }
  return `${groups
    .slice(0, prefix / 16)
    .map((group) => group.replace(/^0+(?=.)/, ""))
    .join(":")}::/${prefix}`;
}
