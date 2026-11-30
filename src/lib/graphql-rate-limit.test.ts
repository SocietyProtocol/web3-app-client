import { describe, expect, it, vi } from "vitest";
import {
  clientIp,
  graphqlRateLimitConfig,
  TokenBucketLimiter,
} from "./graphql-rate-limit";

describe("clientIp", () => {
  it("prefers cf-connecting-ip, then the last x-forwarded-for hop, and ignores x-real-ip", () => {
    expect(
      clientIp(
        new Headers({
          "cf-connecting-ip": "198.51.100.1",
          "x-real-ip": "198.51.100.2",
          "x-forwarded-for": "203.0.113.9, 198.51.100.3",
        }),
      ),
    ).toBe("198.51.100.1");
    expect(
      clientIp(
        new Headers({
          "x-real-ip": "198.51.100.2",
          "x-forwarded-for": "203.0.113.9, 198.51.100.3",
        }),
      ),
    ).toBe("198.51.100.3");
    expect(clientIp(new Headers({ "x-real-ip": "198.51.100.2" }))).toBe("unknown");
    expect(
      clientIp(new Headers({ "x-forwarded-for": "203.0.113.9, 198.51.100.3" })),
    ).toBe("198.51.100.3");
    expect(clientIp(new Headers())).toBe("unknown");
  });
});

describe("TokenBucketLimiter", () => {
  it("keeps separate buckets per key and refills over the window", () => {
    const limiter = new TokenBucketLimiter(2, 2_000);
    expect(limiter.take("a", 0)).toBe(true);
    expect(limiter.take("a", 0)).toBe(true);
    expect(limiter.take("a", 0)).toBe(false);
    expect(limiter.take("b", 0)).toBe(true);
    expect(limiter.take("a", 999)).toBe(false);
    expect(limiter.take("a", 1_000)).toBe(true);
  });

  it("caps the key map without forgetting an exhausted key", () => {
    const limiter = new TokenBucketLimiter(1, 60_000, 2);
    expect(limiter.take("a", 0)).toBe(true);
    expect(limiter.take("b", 0)).toBe(true);
    // Both buckets are empty, so a new key is refused rather than evicting one.
    expect(limiter.take("c", 0)).toBe(false);
    expect(limiter.take("a", 0)).toBe(false);
    // Once "a" has refilled, it is dropped to make room.
    expect(limiter.take("c", 60_000)).toBe(true);
  });
});

describe("graphqlRateLimitConfig", () => {
  it("defaults to a burst of 600 refilling at 10 a second", () => {
    const warn = vi.fn();
    expect(graphqlRateLimitConfig({}, warn)).toEqual({
      burst: 600,
      perSecond: 10,
      refillMs: 60_000,
      retryAfterSeconds: 1,
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it("reads both values from the environment", () => {
    const warn = vi.fn();
    expect(
      graphqlRateLimitConfig(
        { GRAPHQL_RATE_LIMIT_BURST: " 1200 ", GRAPHQL_RATE_LIMIT_PER_SECOND: "20" },
        warn,
      ),
    ).toEqual({ burst: 1200, perSecond: 20, refillMs: 60_000, retryAfterSeconds: 1 });
    expect(graphqlRateLimitConfig({ GRAPHQL_RATE_LIMIT_PER_SECOND: "1" }, warn)).toEqual({
      burst: 600,
      perSecond: 1,
      refillMs: 600_000,
      retryAfterSeconds: 1,
    });
    expect(graphqlRateLimitConfig({ GRAPHQL_RATE_LIMIT_BURST: "" }, warn).burst).toBe(600);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    ["0"],
    ["-5"],
    ["1.5"],
    ["1e3"],
    ["abc"],
    ["100001"],
    ["Infinity"],
  ])("ignores burst %j, logs it, and keeps the default", (value) => {
    const warn = vi.fn();
    expect(graphqlRateLimitConfig({ GRAPHQL_RATE_LIMIT_BURST: value }, warn).burst).toBe(600);
    expect(warn).toHaveBeenCalledWith(
      "[api/graphql] GRAPHQL_RATE_LIMIT_BURST must be a whole number from 1 to 100000; using 600",
    );
  });

  it.each([["0"], ["10001"], ["0.5"], ["ten"]])(
    "ignores per-second %j, logs it, and keeps the default",
    (value) => {
      const warn = vi.fn();
      expect(
        graphqlRateLimitConfig({ GRAPHQL_RATE_LIMIT_PER_SECOND: value }, warn).perSecond,
      ).toBe(10);
      expect(warn).toHaveBeenCalledTimes(1);
    },
  );
});
