import { useEffect, useMemo, useState } from "react";
import { pollMs } from "@/lib/e2e-timing";
import { BROWSER_GRAPH_ENDPOINT } from "@/lib/graph-fetch";
import { PERSISTED_GRAPH_DOCUMENTS } from "@/lib/persisted-graphql.generated";

interface WaitForSubgraphSyncOptions {
  interval?: number;
  timeout?: number;
  enabled?: boolean;
}

const defaultOptions: Required<WaitForSubgraphSyncOptions> = {
  interval: 1000,
  timeout: 120_000,
  enabled: true,
};

/**
 * The e2e build may poll faster, but not faster than this: every poll is a
 * request to /api/graphql, which counts against the visitor's budget.
 */
const E2E_INTERVAL_FLOOR_MS = 500;

/** How long to wait between two polls when the caller names no interval. */
export const defaultSyncInterval = () =>
  pollMs(defaultOptions.interval, { floor: E2E_INTERVAL_FLOOR_MS });

/**
 * The wait before the n-th next poll, in multiples of the interval: 1, 2, 3,
 * then 5 for every further poll. With the default interval that is 1 s, 2 s,
 * 3 s, then every 5 s, so a stalled subgraph costs 26 requests over the
 * two minutes instead of about 110.
 */
const BACKOFF_STEPS = [1, 2, 3, 5] as const;

export const syncPollDelay = (attempt: number, interval: number) =>
  interval * BACKOFF_STEPS[Math.min(attempt, BACKOFF_STEPS.length - 1)];

/** /api/graphql answers 429 (visitor budget) and 503 (gateway busy) with Retry-After. */
const BUSY_STATUSES = new Set([429, 503]);
const MAX_RETRY_AFTER_MS = 60_000;

enum Status {
  Idle = "idle",
  Waiting = "waiting",
  Synced = "synced",
  Timeout = "timeout",
}

/** A request to /api/graphql that failed; `retryAfterMs` when the server asked us to wait. */
export class SubgraphStatusError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "SubgraphStatusError";
  }
}

/** Retry-After in whole seconds, as /api/graphql sends it, bounded to a minute. */
function retryAfterMs(response: Response): number | undefined {
  if (!BUSY_STATUSES.has(response.status)) return undefined;
  const value = response.headers.get("retry-after")?.trim() ?? "";
  if (!/^\d{1,6}$/.test(value)) return undefined;
  return Math.min(Number(value) * 1000, MAX_RETRY_AFTER_MS);
}

/**
 * The answer to a persisted query on /api/graphql. Sent with fetch rather
 * than the Graph Client so that the answer's status and Retry-After are
 * visible and `signal` cancels it.
 */
export async function fetchPersistedQuery<T>(
  operationName: string,
  variables: Record<string, unknown>,
  signal?: AbortSignal,
) {
  const query = PERSISTED_GRAPH_DOCUMENTS.get(operationName);
  if (!query) throw new SubgraphStatusError(`The ${operationName} query is not persisted`);
  const response = await fetch(BROWSER_GRAPH_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query, operationName, variables }),
    signal,
  });
  if (!response.ok) {
    throw new SubgraphStatusError(
      `${operationName} request failed with ${response.status}`,
      retryAfterMs(response),
    );
  }
  return (await response.json().catch(() => null)) as {
    data?: T | null;
    errors?: Array<{ message?: unknown }>;
  } | null;
}

/**
 * The block the subgraph has indexed, from the persisted Status query.
 * Throws SubgraphStatusError when there is no block number in the answer.
 */
export async function fetchSubgraphStatus(signal?: AbortSignal): Promise<bigint> {
  const body = await fetchPersistedQuery<{
    _meta?: { block?: { number?: unknown } } | null;
  }>("Status", {}, signal);
  const number = body?.data?._meta?.block?.number;
  if (typeof number === "number" && Number.isSafeInteger(number) && number >= 0) {
    return BigInt(number);
  }
  const message = body?.errors?.[0]?.message;
  throw new SubgraphStatusError(
    typeof message === "string" ? message : "Status answer has no block number",
  );
}

/** Resolves after `ms`, or as soon as `signal` aborts. */
function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
  });
}

export type SyncOutcome = "synced" | "timeout" | "aborted";

/**
 * Asks until `poll` answers true, with back-off (syncPollDelay) and never
 * sooner than a Retry-After allows. Ends with "timeout" once `timeout` ms
 * have passed since it started, whether the polls answered or failed, and
 * with "aborted" when `signal` aborts.
 */
export async function pollSubgraph({
  poll,
  interval,
  timeout,
  signal,
}: {
  poll: (signal: AbortSignal) => Promise<boolean>;
  interval: number;
  timeout: number;
  signal: AbortSignal;
}): Promise<SyncOutcome> {
  const deadline = Date.now() + timeout;

  for (let attempt = 0; ; attempt++) {
    if (signal.aborted) return "aborted";
    if (Date.now() >= deadline) return "timeout";

    let retryAfter = 0;
    try {
      const done = await poll(signal);
      if (signal.aborted) return "aborted";
      if (done) return "synced";
    } catch (error) {
      if (signal.aborted) return "aborted";
      console.error("Error polling the subgraph:", error);
      if (error instanceof SubgraphStatusError) {
        retryAfter = error.retryAfterMs ?? 0;
      }
    }

    // Never sleep past the deadline: the next round then times out at once
    // instead of sending one more request.
    const delay = Math.max(syncPollDelay(attempt, interval), retryAfter);
    await sleep(Math.min(delay, Math.max(0, deadline - Date.now())), signal);
  }
}

/** Polls Status until the subgraph has indexed `targetBlock`. */
export const waitForSubgraphSync = ({
  targetBlock,
  onIndexedBlock,
  fetchStatus = fetchSubgraphStatus,
  ...options
}: {
  targetBlock: bigint;
  interval: number;
  timeout: number;
  signal: AbortSignal;
  onIndexedBlock?: (block: bigint) => void;
  fetchStatus?: (signal: AbortSignal) => Promise<bigint>;
}): Promise<SyncOutcome> =>
  pollSubgraph({
    ...options,
    poll: async (signal) => {
      const indexed = await fetchStatus(signal);
      if (!signal.aborted) onIndexedBlock?.(indexed);
      return indexed >= targetBlock;
    },
  });

export const useWaitForSubgraphSync = (
  targetBlock?: bigint,
  options?: WaitForSubgraphSyncOptions,
) => {
  const [internalStatus, setInternalStatus] = useState<
    Status.Waiting | Status.Synced | Status.Timeout
  >(Status.Waiting);
  const [indexedBlock, setIndexedBlock] = useState<bigint | null>(null);

  const interval = options?.interval ?? defaultSyncInterval();
  const timeout = options?.timeout ?? defaultOptions.timeout;
  const enabled = options?.enabled ?? defaultOptions.enabled;

  useEffect(() => {
    if (!enabled || !targetBlock) return;
    const controller = new AbortController();
    const { signal } = controller;

    async function wait(target: bigint) {
      setInternalStatus(Status.Waiting);
      const outcome = await waitForSubgraphSync({
        targetBlock: target,
        interval,
        timeout,
        signal,
        onIndexedBlock: setIndexedBlock,
      });
      if (outcome === "synced") setInternalStatus(Status.Synced);
      if (outcome === "timeout") setInternalStatus(Status.Timeout);
    }

    wait(targetBlock);

    return () => controller.abort();
  }, [enabled, interval, targetBlock, timeout]);

  const status = useMemo(
    () => (!enabled || !targetBlock ? Status.Idle : internalStatus),
    [enabled, targetBlock, internalStatus],
  );

  return useMemo(
    () => ({
      status,
      indexedBlock,
      isIdle: status === Status.Idle,
      isWaiting: status === Status.Waiting,
      isSynced: status === Status.Synced,
      isTimeout: status === Status.Timeout,
    }),
    [indexedBlock, status],
  );
};
