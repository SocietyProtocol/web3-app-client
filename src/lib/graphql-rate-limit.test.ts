import { describe, expect, it } from "vitest";
import { clientIp, TokenBucketLimiter } from "./graphql-rate-limit";

describe("clientIp", () => {
  it("prefers cf-connecting-ip, then x-real-ip, then the last x-forwarded-for hop", () => {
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
    ).toBe("198.51.100.2");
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
