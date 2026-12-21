import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PERSISTED_GRAPH_DOCUMENTS } from "@/lib/persisted-graphql.generated";
import {
  fetchSubgraphStatus,
  SubgraphStatusError,
  syncPollDelay,
  waitForSubgraphSync,
} from "./useWaitForSubgraphSync";

const TIMEOUT = 120_000;
const INTERVAL = 1_000;

function statusAnswer(block: number) {
  return Response.json({ data: { _meta: { block: { number: block } } } });
}

function busyAnswer(status: number, retryAfter?: string) {
  return Response.json(
    { errors: [{ message: "Too many GraphQL requests" }] },
    { status, headers: retryAfter ? { "retry-after": retryAfter } : {} },
  );
}

const fetchMock = vi.fn<Parameters<typeof fetch>, ReturnType<typeof fetch>>();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("fetchSubgraphStatus", () => {
  it("sends the persisted Status query with empty variables and the abort signal", async () => {
    fetchMock.mockResolvedValueOnce(statusAnswer(42));
    const controller = new AbortController();

    expect(await fetchSubgraphStatus(controller.signal)).toBe(BigInt(42));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/graphql");
    expect(init?.method).toBe("POST");
    expect(init?.signal).toBe(controller.signal);
    expect(JSON.parse(String(init?.body))).toEqual({
      query: PERSISTED_GRAPH_DOCUMENTS.get("Status"),
      operationName: "Status",
      variables: {},
    });
  });

  it.each([
    [429, "7", 7_000],
    [503, "2", 2_000],
    [429, "3600", 60_000],
    [429, undefined, undefined],
    [429, "soon", undefined],
    [500, "5", undefined],
  ])("a %i with Retry-After %s asks for a wait of %s ms", async (status, header, wait) => {
    fetchMock.mockResolvedValueOnce(busyAnswer(status, header));
    const error = await fetchSubgraphStatus().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SubgraphStatusError);
    expect((error as SubgraphStatusError).retryAfterMs).toBe(wait);
  });

  it("fails on an answer without a block number", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ errors: [{ message: "indexing error" }] }));
    await expect(fetchSubgraphStatus()).rejects.toThrow("indexing error");
    fetchMock.mockResolvedValueOnce(Response.json({ data: { _meta: null } }));
    await expect(fetchSubgraphStatus()).rejects.toThrow(SubgraphStatusError);
  });
});

describe("syncPollDelay", () => {
  it("backs off 1, 2, 3, then 5 intervals", () => {
    expect([0, 1, 2, 3, 4, 10].map((attempt) => syncPollDelay(attempt, INTERVAL))).toEqual([
      1_000, 2_000, 3_000, 5_000, 5_000, 5_000,
    ]);
    // The e2e build's interval scales the whole schedule.
    expect([0, 3].map((attempt) => syncPollDelay(attempt, 500))).toEqual([500, 2_500]);
  });
});

/** Runs waitForSubgraphSync on fake timers and records when each poll was sent. */
function run(
  answer: (poll: number) => Promise<bigint>,
  { targetBlock = BigInt(100), timeout = TIMEOUT } = {},
) {
  vi.useFakeTimers();
  const started = Date.now();
  const pollsAt: number[] = [];
  const controller = new AbortController();
  const outcome = waitForSubgraphSync({
    targetBlock,
    interval: INTERVAL,
    timeout,
    signal: controller.signal,
    fetchStatus: () => {
      pollsAt.push(Date.now() - started);
      return answer(pollsAt.length);
    },
  });
  let settled: string | undefined;
  void outcome.then((value) => (settled = value));
  return { outcome, pollsAt, controller, settled: () => settled };
}

describe("waitForSubgraphSync", () => {
  it("is synced as soon as the subgraph has the block, after a short back-off", async () => {
    const { outcome, pollsAt } = run(async (poll) => BigInt(poll < 3 ? 99 : 100));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await outcome).toBe("synced");
    expect(pollsAt).toEqual([0, 1_000, 3_000]);
  });

  it("gives up after the timeout when every poll fails, and sends nothing afterwards", async () => {
    // Without the timeout check on the error path this never ended.
    const { outcome, pollsAt, settled } = run(async () => {
      throw new SubgraphStatusError("Status request failed with 502");
    });
    await vi.advanceTimersByTimeAsync(TIMEOUT + 1_000);
    expect(settled()).toBe("timeout");
    expect(await outcome).toBe("timeout");
    // 0, 1, 3, 6, 11, then every 5 s up to 116 s: 26 polls, not about 110.
    expect(pollsAt.slice(0, 5)).toEqual([0, 1_000, 3_000, 6_000, 11_000]);
    expect(pollsAt).toHaveLength(26);
    expect(Math.max(...pollsAt)).toBeLessThan(TIMEOUT);

    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(pollsAt).toHaveLength(26);
  });

  it("gives up after the timeout when the subgraph answers but lags", async () => {
    const { outcome, pollsAt } = run(async () => BigInt(1));
    await vi.advanceTimersByTimeAsync(TIMEOUT + 1_000);
    expect(await outcome).toBe("timeout");
    expect(pollsAt).toHaveLength(26);
  });

  it("waits as long as Retry-After asks after a 429", async () => {
    const { outcome, pollsAt } = run(async (poll) => {
      if (poll === 1) throw new SubgraphStatusError("Status request failed with 429", 60_000);
      return BigInt(100);
    });
    await vi.advanceTimersByTimeAsync(59_999);
    expect(pollsAt).toEqual([0]);
    await vi.advanceTimersByTimeAsync(1);
    expect(await outcome).toBe("synced");
    expect(pollsAt).toEqual([0, 60_000]);
  });

  it("does not sleep past the deadline for a long Retry-After", async () => {
    const { outcome, pollsAt, settled } = run(
      async () => {
        throw new SubgraphStatusError("Status request failed with 429", 60_000);
      },
      { timeout: 90_000 },
    );
    await vi.advanceTimersByTimeAsync(90_000);
    expect(settled()).toBe("timeout");
    expect(await outcome).toBe("timeout");
    expect(pollsAt).toEqual([0, 60_000]);
  });

  it("stops at once when aborted", async () => {
    const { outcome, pollsAt, controller } = run(async () => BigInt(1));
    await vi.advanceTimersByTimeAsync(1_500);
    controller.abort();
    expect(await outcome).toBe("aborted");
    await vi.advanceTimersByTimeAsync(TIMEOUT);
    expect(pollsAt).toEqual([0, 1_000]);
  });
});
