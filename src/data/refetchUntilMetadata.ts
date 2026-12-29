import { hashKey, QueryClient, QueryKey } from "@tanstack/react-query";
import {
  defaultSyncInterval,
  pollSubgraph,
} from "@/hooks/useWaitForSubgraphSync";

const TIMEOUT_MS = 60_000;

/** The running wait of each query, so that a later save replaces it. */
const waits = new Map<string, AbortController>();

interface RefetchUntilMetadataOptions<T> {
  queryClient: QueryClient;
  queryKey: QueryKey;
  fetchData: (signal: AbortSignal) => Promise<T>;
  /**
   * An answer from just now, after the save: it is looked at instead of
   * asking at once a second time.
   */
  refetched?: T;
  /** Whether the answer has the metadata that was just saved. */
  hasSavedMetadata: (data: T) => boolean;
  /** What to show of an answer without it; undefined keeps what is shown. */
  whilePending?: (data: T) => T | undefined;
  /** Other queries that show the same metadata, refetched once it is there. */
  queryKeysToInvalidate: QueryKey[];
}

/**
 * The subgraph reads a metadata file from IPFS some time after it has
 * indexed the transaction that names it, and `metadata` is null until then.
 * Asks again, for a minute at most, until the saved metadata is there.
 */
export async function refetchUntilMetadata<T>({
  queryClient,
  queryKey,
  fetchData,
  refetched,
  hasSavedMetadata,
  whilePending = (data) => data,
  queryKeysToInvalidate,
}: RefetchUntilMetadataOptions<T>) {
  const key = hashKey(queryKey);
  waits.get(key)?.abort();
  const controller = new AbortController();
  waits.set(key, controller);

  let known = refetched ?? undefined;
  const outcome = await pollSubgraph({
    interval: defaultSyncInterval(),
    timeout: TIMEOUT_MS,
    signal: controller.signal,
    poll: async (signal) => {
      if (known !== undefined) {
        const done = hasSavedMetadata(known);
        known = undefined;
        return done;
      }
      const data = await fetchData(signal);
      if (signal.aborted) return false;
      const done = hasSavedMetadata(data);
      queryClient.setQueryData<T>(queryKey, done ? data : whilePending(data));
      return done;
    },
  });

  if (waits.get(key) === controller) waits.delete(key);
  if (outcome !== "synced") return;
  await Promise.all(
    queryKeysToInvalidate.map((queryKey) =>
      queryClient.invalidateQueries({ queryKey }),
    ),
  );
}
