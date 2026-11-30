import { useEffect, useMemo, useState } from "react";
import { BROWSER_GRAPH_ENDPOINT } from "@/lib/graph-fetch";
import { PERSISTED_GRAPH_DOCUMENTS } from "@/lib/persisted-graphql.generated";

interface WaitForSubgraphSyncOptions {
  timeout?: number;
  enabled?: boolean;
}

const defaultOptions: Required<WaitForSubgraphSyncOptions> = {
  timeout: 120_000,
  enabled: true,
};

/**
 * Wait before the 1st, 2nd and 3rd follow-up Status request, then
 * MAX_POLL_DELAY_MS between every later one. Every poll is a request to
 * /api/graphql, which shares the visitor's rate-limit budget with the rest of
 * the page; a full 120 s stall costs about 26 requests instead of 120.
 */
export const POLL_DELAYS_MS = [1_000, 2_000, 3_000] as const;
export const MAX_POLL_DELAY_MS = 5_000;
/** Never wait longer than this for one Retry-After, whatever the server says. */
export const MAX_RETRY_AFTER_MS = 60_000;

const RETRY_AFTER_STATUSES = new Set([429, 503]);

enum Status {
  Idle = "idle",
  Waiting = "waiting",
  Synced = "synced",
  Timeout = "timeout",
}

export class SubgraphStatusError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "SubgraphStatusError";
  }
}

export function pollDelayMs(attempt: number): number {
  return POLL_DELAYS_MS[attempt] ?? MAX_POLL_DELAY_MS;
}

/** Retry-After as delta-seconds or an HTTP date, in ms; undefined if absent or unreadable. */
export function parseRetryAfterMs(
  value: string | null | undefined,
  now = Date.now(),
): number | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  let ms: number;
  if (/^\d+$/.test(trimmed)) {
    ms = Number(trimmed) * 1000;
  } else {
    const date = Date.parse(trimmed);
    if (Number.isNaN(date)) return undefined;
    ms = date - now;
  }
  return Math.min(Math.max(ms, 0), MAX_RETRY_AFTER_MS);
}

/**
 * One Status request to the same-origin GraphQL route. It talks to the route
 * directly rather than through Graph Client so the poll loop can see the HTTP
 * status and Retry-After of a rate-limited or busy answer, and so the request
 * is cancelled when the component unmounts.
 */
export async function fetchSubgraphStatus(
  signal?: AbortSignal,
): Promise<bigint> {
  const response = await fetch(BROWSER_GRAPH_ENDPOINT, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      query: PERSISTED_GRAPH_DOCUMENTS.get("Status"),
      operationName: "Status",
      variables: {},
    }),
    signal,
  });

  if (!response.ok) {
    throw new SubgraphStatusError(
      `Status request failed with HTTP ${response.status}`,
      response.status,
      RETRY_AFTER_STATUSES.has(response.status)
        ? parseRetryAfterMs(response.headers.get("retry-after"))
        : undefined,
    );
  }

  const body = (await response.json()) as {
    data?: { _meta?: { block?: { number?: unknown } } } | null;
  };
  const number = body?.data?._meta?.block?.number;
  if (typeof number !== "number" && typeof number !== "string") {
    throw new SubgraphStatusError("Status response had no block number");
  }
  return BigInt(number);
}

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

export interface PollSubgraphSyncParams {
  targetBlock: bigint;
  timeout: number;
  signal: AbortSignal;
  onIndexedBlock?: (block: bigint) => void;
  fetchStatus?: (signal: AbortSignal) => Promise<bigint>;
}

/**
 * Poll Status until the subgraph has indexed targetBlock, the timeout passes
 * (on success and error answers alike) or the signal aborts. Backs off
 * 1, 2, 3, then 5 s, and waits at least Retry-After after a 429 or 503.
 */
export async function pollSubgraphSync({
  targetBlock,
  timeout,
  signal,
  onIndexedBlock,
  fetchStatus = fetchSubgraphStatus,
}: PollSubgraphSyncParams): Promise<"synced" | "timeout" | "aborted"> {
  const deadline = Date.now() + timeout;

  for (let attempt = 0; ; attempt++) {
    if (signal.aborted) return "aborted";
    if (Date.now() >= deadline) return "timeout";

    let delay = pollDelayMs(attempt);
    try {
      const indexedBlock = await fetchStatus(signal);
      if (signal.aborted) return "aborted";
      onIndexedBlock?.(indexedBlock);
      if (indexedBlock >= targetBlock) return "synced";
    } catch (error) {
      if (signal.aborted) return "aborted";
      console.error("Error polling subgraph status:", error);
      if (error instanceof SubgraphStatusError && error.retryAfterMs) {
        delay = Math.max(delay, error.retryAfterMs);
      }
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) return "timeout";
    await sleep(Math.min(delay, remaining), signal);
  }
}

export const useWaitForSubgraphSync = (
  targetBlock?: bigint,
  options?: WaitForSubgraphSyncOptions,
) => {
  const [internalStatus, setInternalStatus] = useState<
    Status.Waiting | Status.Synced | Status.Timeout
  >(Status.Waiting);
  const [indexedBlock, setIndexedBlock] = useState<bigint | null>(null);

  const timeout = options?.timeout ?? defaultOptions.timeout;
  const enabled = options?.enabled ?? defaultOptions.enabled;

  useEffect(() => {
    if (!enabled || !targetBlock) return;
    const controller = new AbortController();

    async function poll(target: bigint) {
      setInternalStatus(Status.Waiting);
      const result = await pollSubgraphSync({
        targetBlock: target,
        timeout,
        signal: controller.signal,
        onIndexedBlock: setIndexedBlock,
      });
      if (result === "synced") setInternalStatus(Status.Synced);
      else if (result === "timeout") setInternalStatus(Status.Timeout);
    }

    poll(targetBlock);

    return () => controller.abort();
  }, [enabled, targetBlock, timeout]);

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
