import { QueryClient, QueryKey } from "@tanstack/react-query";
import { BadgeDetailsQuery } from "../../../.graphclient";
import { refetchUntilMetadata } from "@/data/refetchUntilMetadata";
import { fetchPersistedQuery } from "@/hooks/useWaitForSubgraphSync";
import { requireGraphData } from "@/lib/graph-response";
import { badgeQueryKey } from "./badgeQuery";

/**
 * Refetches a badge until the subgraph has read the metadata file at `uri`.
 * For after the transaction has invalidated the badge.
 */
export const refetchSavedBadge = (
  queryClient: QueryClient,
  id: string,
  uri: string,
  queryKeysToInvalidate: QueryKey[],
) =>
  refetchUntilMetadata<BadgeDetailsQuery>({
    queryClient,
    queryKey: badgeQueryKey(id),
    fetchData: async (signal) => {
      const body = await fetchPersistedQuery<BadgeDetailsQuery>("BadgeDetails", { id }, signal);
      return requireGraphData(body?.data, "Badge");
    },
    refetched: queryClient.getQueryData<BadgeDetailsQuery>(badgeQueryKey(id)),
    hasSavedMetadata: ({ badge }) => badge?.uri === uri && !!badge.metadata,
    queryKeysToInvalidate,
  });
