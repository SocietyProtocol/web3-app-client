import { describe, expect, it } from "vitest";

import { TokenBucketLimiter, clientIp, ipSubnetKey } from "./rate-limit";

describe("clientIp", () => {
  const headers = (h: Record<string, string>) => new Headers(h);

  it("prefers cf-connecting-ip over x-forwarded-for and x-real-ip", () => {
    expect(
      clientIp(
        headers({
          "cf-connecting-ip": " 203.0.113.7 ",
          "x-forwarded-for": "198.51.100.1, 172.68.0.1",
          "x-real-ip": "203.0.113.9",
        }),
      ),
    ).toBe("203.0.113.7");
  });

  it("uses the last x-forwarded-for hop and prefers it over x-real-ip", () => {
    expect(
      clientIp(
        headers({
          "x-forwarded-for": "198.51.100.1, 172.68.0.1",
          "x-real-ip": "203.0.113.9",
        }),
      ),
    ).toBe("172.68.0.1");
    expect(clientIp(headers({ "x-forwarded-for": " 198.51.100.4 " }))).toBe("198.51.100.4");
  });

  it("falls back to x-real-ip when cf-connecting-ip and x-forwarded-for are absent or blank", () => {
    expect(clientIp(headers({ "x-real-ip": " 203.0.113.9 " }))).toBe("203.0.113.9");
    expect(
      clientIp(headers({ "cf-connecting-ip": "   ", "x-forwarded-for": " , ", "x-real-ip": "203.0.113.9" })),
    ).toBe("203.0.113.9");
  });

  it("falls back to unknown when no visitor IP header is present", () => {
    expect(clientIp(headers({}))).toBe("unknown");
    expect(clientIp(headers({ "x-real-ip": "   " }))).toBe("unknown");
  });
});

describe("ipSubnetKey", () => {
  it("keeps IPv4 addresses as is", () => {
    expect(ipSubnetKey("198.51.100.7")).toBe("198.51.100.7");
  });

  it("collapses IPv6 addresses to a canonical /64 prefix", () => {
    expect(ipSubnetKey("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2::/64");
    expect(ipSubnetKey("2001:DB8:1:2:bbbb:cccc:dddd:eeee")).toBe("2001:db8:1:2::/64");
    expect(ipSubnetKey("2001:0db8::5")).toBe("2001:db8:0:0::/64");
    expect(ipSubnetKey("2001:db8:1:3::1")).toBe("2001:db8:1:3::/64");
    expect(ipSubnetKey("::1")).toBe("0:0:0:0::/64");
  });

  it("returns undefined for unknown visitors", () => {
    expect(ipSubnetKey("unknown")).toBeUndefined();
  });
});

describe("TokenBucketLimiter", () => {
  it("limits a key until it refills and tracks keys independently", () => {
    const limiter = new TokenBucketLimiter(2, 1_000);
    expect(limiter.take("a", 0)).toBe(true);
    expect(limiter.take("a", 0)).toBe(true);
    expect(limiter.take("a", 0)).toBe(false);
    expect(limiter.take("b", 0)).toBe(true);
    expect(limiter.take("a", 499)).toBe(false);
    expect(limiter.take("a", 500)).toBe(true);
  });

  it("keeps an exhausted key limited when new keys fill the map", () => {
    const limiter = new TokenBucketLimiter(2, 1_000, 3);
    limiter.take("victim", 0);
    limiter.take("victim", 0);
    for (let i = 0; i < 10; i++) {
      expect(limiter.take(`flood-${i}`, 1)).toBe(true);
    }
    expect(limiter.take("victim", 2)).toBe(false);
  });

  it("evicts fully refilled buckets before partly used ones", () => {
    const limiter = new TokenBucketLimiter(2, 1_000, 2);
    limiter.take("old", 0);
    limiter.take("busy", 900);
    limiter.take("busy", 900);
    expect(limiter.take("new", 1_000)).toBe(true);
    expect(limiter.take("busy", 1_000)).toBe(false);
  });

  it("refuses new keys when every tracked bucket is exhausted", () => {
    const limiter = new TokenBucketLimiter(1, 1_000, 2);
    limiter.take("a", 0);
    limiter.take("b", 0);
    expect(limiter.take("c", 0)).toBe(false);
    expect(limiter.take("a", 0)).toBe(false);
    expect(limiter.take("c", 1_000)).toBe(true);
  });

  it("reports availability with has() without spending a token", () => {
    const limiter = new TokenBucketLimiter(1, 1_000);
    expect(limiter.has("a", 0)).toBe(true);
    expect(limiter.has("a", 0)).toBe(true);
    expect(limiter.take("a", 0)).toBe(true);
    expect(limiter.has("a", 0)).toBe(false);
    expect(limiter.has("a", 1_000)).toBe(true);
  });

  it("reports milliseconds until the next token with msUntilToken()", () => {
    const limiter = new TokenBucketLimiter(10, 1_000);
    expect(limiter.msUntilToken("a", 0)).toBe(0);
    for (let i = 0; i < 10; i++) limiter.take("a", 0);
    expect(limiter.msUntilToken("a", 0)).toBe(100);
    expect(limiter.msUntilToken("a", 60)).toBe(40);
    expect(limiter.msUntilToken("a", 100)).toBe(0);
  });

  it("returns a taken token with give(), capped at capacity", () => {
    const limiter = new TokenBucketLimiter(1, 1_000);
    limiter.give("untracked", 0);
    expect(limiter.take("a", 0)).toBe(true);
    limiter.give("a", 0);
    limiter.give("a", 0);
    expect(limiter.take("a", 0)).toBe(true);
    expect(limiter.take("a", 0)).toBe(false);
  });

  it("clears all buckets on reset()", () => {
    const limiter = new TokenBucketLimiter(1, 60_000);
    expect(limiter.take("a", 0)).toBe(true);
    expect(limiter.take("a", 0)).toBe(false);
    limiter.reset();
    expect(limiter.take("a", 0)).toBe(true);
  });
});
