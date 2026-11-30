import { afterEach, describe, expect, it, vi } from "vitest";
import {
  graphqlRateLimitBudget,
  graphqlRateLimitFromEnv,
  graphqlRefillMs,
  graphqlRetryAfterSeconds,
  resetGraphqlRateLimit,
  takeGraphqlRequest,
} from "./graphql-rate-limit-budget";

describe("graphqlRateLimitFromEnv", () => {
  it("defaults to a burst of 600 refilling ten a second", () => {
    const warn = vi.fn();
    expect(graphqlRateLimitFromEnv({}, warn)).toEqual({ burst: 600, perSecond: 10 });
    expect(graphqlRateLimitFromEnv({ GRAPHQL_RATE_LIMIT_BURST: " ", GRAPHQL_RATE_LIMIT_PER_SECOND: "" }, warn)).toEqual({
      burst: 600,
      perSecond: 10,
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it("reads whole numbers in range", () => {
    expect(
      graphqlRateLimitFromEnv({ GRAPHQL_RATE_LIMIT_BURST: "1200", GRAPHQL_RATE_LIMIT_PER_SECOND: " 20 " }, vi.fn()),
    ).toEqual({ burst: 1200, perSecond: 20 });
    expect(
      graphqlRateLimitFromEnv({ GRAPHQL_RATE_LIMIT_BURST: "1", GRAPHQL_RATE_LIMIT_PER_SECOND: "10000" }, vi.fn()),
    ).toEqual({ burst: 1, perSecond: 10_000 });
    expect(graphqlRateLimitFromEnv({ GRAPHQL_RATE_LIMIT_BURST: "100000" }, vi.fn()).burst).toBe(100_000);
  });

  it.each(["0", "-5", "1.5", "1e3", "abc", "600abc", "100001", "0x10", "99999999999999999999"])(
    "keeps the default for %j and warns",
    (value) => {
      const warn = vi.fn();
      expect(
        graphqlRateLimitFromEnv({ GRAPHQL_RATE_LIMIT_BURST: value, GRAPHQL_RATE_LIMIT_PER_SECOND: value }, warn),
      ).toEqual({ burst: 600, perSecond: 10 });
      expect(warn).toHaveBeenCalledTimes(2);
      expect(warn.mock.calls[0][0]).toContain("GRAPHQL_RATE_LIMIT_BURST");
      expect(warn.mock.calls[1][0]).toContain("GRAPHQL_RATE_LIMIT_PER_SECOND");
    },
  );

  it("refuses a refill above 10000 a second", () => {
    expect(graphqlRateLimitFromEnv({ GRAPHQL_RATE_LIMIT_PER_SECOND: "10001" }, vi.fn()).perSecond).toBe(10);
  });
});

describe("graphqlRefillMs and graphqlRetryAfterSeconds", () => {
  it("refills the whole burst at the per-second rate", () => {
    expect(graphqlRefillMs({ burst: 600, perSecond: 10 })).toBe(60_000);
    expect(graphqlRefillMs({ burst: 60, perSecond: 1 })).toBe(60_000);
    expect(graphqlRefillMs({ burst: 5, perSecond: 10 })).toBe(500);
  });

  it("rounds up to whole seconds, at least one", () => {
    expect(graphqlRetryAfterSeconds(0)).toBe(1);
    expect(graphqlRetryAfterSeconds(100)).toBe(1);
    expect(graphqlRetryAfterSeconds(1_001)).toBe(2);
  });
});

describe("takeGraphqlRequest", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    resetGraphqlRateLimit();
  });

  it("serves a visitor 600 at once by default, then refuses with a Retry-After of one second", () => {
    resetGraphqlRateLimit();
    expect(graphqlRateLimitBudget()).toEqual({ burst: 600, perSecond: 10 });
    for (let i = 0; i < 600; i++) expect(takeGraphqlRequest("budget-a", 0)).toBeUndefined();
    expect(takeGraphqlRequest("budget-a", 0)).toBe(1);
    // Another visitor has a bucket of their own.
    expect(takeGraphqlRequest("budget-b", 0)).toBeUndefined();
    // Ten a second refill.
    for (let i = 0; i < 10; i++) expect(takeGraphqlRequest("budget-a", 1_000)).toBeUndefined();
    expect(takeGraphqlRequest("budget-a", 1_000)).toBe(1);
  });

  it("re-reads the environment after a reset", () => {
    vi.stubEnv("GRAPHQL_RATE_LIMIT_BURST", "2");
    vi.stubEnv("GRAPHQL_RATE_LIMIT_PER_SECOND", "1");
    resetGraphqlRateLimit();
    expect(graphqlRateLimitBudget()).toEqual({ burst: 2, perSecond: 1 });
    expect(takeGraphqlRequest("budget-env", 0)).toBeUndefined();
    expect(takeGraphqlRequest("budget-env", 0)).toBeUndefined();
    expect(takeGraphqlRequest("budget-env", 0)).toBe(1);
    expect(takeGraphqlRequest("budget-env", 1_000)).toBeUndefined();
  });
});
