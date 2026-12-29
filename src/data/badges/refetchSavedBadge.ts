import { QueryClient, QueryKey } from "@tanstack/react-query";
import { BadgeQuery } from "../../../.graphclient";
import { refetchUntilMetadata } from "@/data/refetchUntilMetadata";
import { fetchPersistedQuery } from "@/hooks/useWaitForSubgraphSync";
import { requireGraphData } from "@/lib/graph-response";
import { badgeQueryKey } from "./badgeQuery";

/** Refetches a badge until the subgraph has read the metadata file at `uri`. */
export const refetchSavedBadge = (
  queryClient: QueryClient,
  id: string,
  uri: string,
  queryKeysToInvalidate: QueryKey[],
) =>
  refetchUntilMetadata<BadgeQuery>({
    queryClient,
    queryKey: badgeQueryKey(id),
    fetchData: async (signal) => {
      const body = await fetchPersistedQuery<BadgeQuery>("Badge", { id }, signal);
      return requireGraphData(body?.data, "Badge");
    },
    hasSavedMetadata: ({ badge }) => badge?.uri === uri && !!badge.metadata,
    queryKeysToInvalidate,
  });
