import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchSubgraphStatus,
  parseRetryAfterMs,
  pollDelayMs,
  pollSubgraphSync,
  SubgraphStatusError,
} from "./useWaitForSubgraphSync";
import { PERSISTED_GRAPH_DOCUMENTS } from "@/lib/persisted-graphql.generated";

function statusResponse(block: number) {
  return new Response(
    JSON.stringify({ data: { _meta: { block: { number: block } } } }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function busyResponse(status: number, retryAfter?: string) {
  return new Response(JSON.stringify({ errors: [{ message: "busy" }] }), {
    status,
    headers: retryAfter ? { "retry-after": retryAfter } : {},
  });
}

describe("fetchSubgraphStatus", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("posts the persisted Status document with empty variables and the signal", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(statusResponse(42));
    const controller = new AbortController();

    await expect(fetchSubgraphStatus(controller.signal)).resolves.toBe(
      BigInt(42),
    );

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/graphql");
    expect(init?.signal).toBe(controller.signal);
    expect(JSON.parse(init?.body as string)).toEqual({
      query: PERSISTED_GRAPH_DOCUMENTS.get("Status"),
      operationName: "Status",
      variables: {},
    });
  });

  it("reports the status and Retry-After of a 429", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(busyResponse(429, "7"));

    const error = await fetchSubgraphStatus().catch((e) => e);
    expect(error).toBeInstanceOf(SubgraphStatusError);
    expect(error.status).toBe(429);
    expect(error.retryAfterMs).toBe(7_000);
  });

  it("ignores Retry-After on other error statuses", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(busyResponse(502, "7"));

    const error = await fetchSubgraphStatus().catch((e) => e);
    expect(error.status).toBe(502);
    expect(error.retryAfterMs).toBeUndefined();
  });

  it("rejects a 200 answer without a block number", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ errors: [{ message: "x" }] })),
    );

    await expect(fetchSubgraphStatus()).rejects.toBeInstanceOf(
      SubgraphStatusError,
    );
  });
});

describe("parseRetryAfterMs", () => {
  it("reads seconds and HTTP dates, and caps both", () => {
    expect(parseRetryAfterMs("3")).toBe(3_000);
    expect(parseRetryAfterMs("100000")).toBe(60_000);
    const now = Date.parse("2026-01-01T00:00:00Z");
    expect(parseRetryAfterMs("Thu, 01 Jan 2026 00:00:05 GMT", now)).toBe(5_000);
    expect(parseRetryAfterMs("Wed, 31 Dec 2025 23:00:00 GMT", now)).toBe(0);
    expect(parseRetryAfterMs("soon")).toBeUndefined();
    expect(parseRetryAfterMs(null)).toBeUndefined();
  });
});

describe("pollDelayMs", () => {
  it("backs off 1, 2, 3, then 5 seconds", () => {
    expect([0, 1, 2, 3, 4, 50].map(pollDelayMs)).toEqual([
      1_000, 2_000, 3_000, 5_000, 5_000, 5_000,
    ]);
  });
});

describe("pollSubgraphSync", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("stops at the timeout while every request fails", async () => {
    const fetchStatus = vi
      .fn()
      .mockRejectedValue(new SubgraphStatusError("HTTP 502", 502));
    const controller = new AbortController();

    const result = pollSubgraphSync({
      targetBlock: BigInt(10),
      timeout: 120_000,
      signal: controller.signal,
      fetchStatus,
    });
    await vi.advanceTimersByTimeAsync(600_000);

    await expect(result).resolves.toBe("timeout");
    // 1+2+3 s, then every 5 s up to 120 s: 26 requests, then none.
    expect(fetchStatus).toHaveBeenCalledTimes(26);
    controller.abort();
  });

  it("backs off between failed requests", async () => {
    const fetchStatus = vi
      .fn()
      .mockRejectedValue(new SubgraphStatusError("HTTP 502", 502));
    const controller = new AbortController();

    pollSubgraphSync({
      targetBlock: BigInt(10),
      timeout: 120_000,
      signal: controller.signal,
      fetchStatus,
    });

    const callsAt = async (ms: number) => {
      await vi.advanceTimersByTimeAsync(ms);
      return fetchStatus.mock.calls.length;
    };
    expect(await callsAt(0)).toBe(1);
    expect(await callsAt(999)).toBe(1);
    expect(await callsAt(1)).toBe(2); // t=1 s
    expect(await callsAt(2_000)).toBe(3); // t=3 s
    expect(await callsAt(3_000)).toBe(4); // t=6 s
    expect(await callsAt(4_999)).toBe(4);
    expect(await callsAt(1)).toBe(5); // t=11 s
    controller.abort();
  });

  it("waits for Retry-After on a 429", async () => {
    const fetchStatus = vi
      .fn()
      .mockRejectedValueOnce(new SubgraphStatusError("HTTP 429", 429, 30_000))
      .mockResolvedValue(BigInt(10));
    const controller = new AbortController();

    const result = pollSubgraphSync({
      targetBlock: BigInt(10),
      timeout: 120_000,
      signal: controller.signal,
      fetchStatus,
    });

    await vi.advanceTimersByTimeAsync(29_999);
    expect(fetchStatus).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchStatus).toHaveBeenCalledTimes(2);
    await expect(result).resolves.toBe("synced");
  });

  it("does not wait past the timeout for a long Retry-After", async () => {
    const fetchStatus = vi
      .fn()
      .mockRejectedValue(new SubgraphStatusError("HTTP 503", 503, 60_000));
    const controller = new AbortController();

    const result = pollSubgraphSync({
      targetBlock: BigInt(10),
      timeout: 10_000,
      signal: controller.signal,
      fetchStatus,
    });
    await vi.advanceTimersByTimeAsync(10_000);

    await expect(result).resolves.toBe("timeout");
    expect(fetchStatus).toHaveBeenCalledTimes(1);
  });

  it("reports synced once the indexed block reaches the target", async () => {
    const fetchStatus = vi
      .fn()
      .mockResolvedValueOnce(BigInt(8))
      .mockResolvedValueOnce(BigInt(9))
      .mockResolvedValue(BigInt(10));
    const onIndexedBlock = vi.fn();
    const controller = new AbortController();

    const result = pollSubgraphSync({
      targetBlock: BigInt(10),
      timeout: 120_000,
      signal: controller.signal,
      fetchStatus,
      onIndexedBlock,
    });
    await vi.advanceTimersByTimeAsync(3_000);

    await expect(result).resolves.toBe("synced");
    expect(fetchStatus).toHaveBeenCalledTimes(3);
    expect(onIndexedBlock.mock.calls.map(([b]) => b)).toEqual([
      BigInt(8),
      BigInt(9),
      BigInt(10),
    ]);
  });

  it("stops polling when aborted", async () => {
    const fetchStatus = vi.fn().mockResolvedValue(BigInt(1));
    const controller = new AbortController();

    const result = pollSubgraphSync({
      targetBlock: BigInt(10),
      timeout: 120_000,
      signal: controller.signal,
      fetchStatus,
    });
    await vi.advanceTimersByTimeAsync(500);
    controller.abort();
    await vi.advanceTimersByTimeAsync(60_000);

    await expect(result).resolves.toBe("aborted");
    expect(fetchStatus).toHaveBeenCalledTimes(1);
  });
});
