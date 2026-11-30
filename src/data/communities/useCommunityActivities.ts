import { infiniteQueryOptions, useInfiniteQuery } from "@tanstack/react-query";
import {
  execute,
  CommunityActivitiesDocument,
  CommunityActivitiesQuery,
} from "../../../.graphclient";
import { requireGraphData } from "@/lib/graph-response";

const DEFAULT_PAGE_SIZE = 7;

// No refetch on tab focus: a focus refetch resends every loaded page at once.
// The feed still refreshes when it is mounted again after it goes stale.
export const communityActivitiesQueryOptions = (
  communityId: string,
  pageSize = DEFAULT_PAGE_SIZE,
) =>
  infiniteQueryOptions({
    queryKey: ["communityActivities", communityId, pageSize],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const res = await execute(CommunityActivitiesDocument, {
        communityId,
        first: pageSize,
        skip: pageParam * pageSize,
      });
      return requireGraphData(
        res.data as CommunityActivitiesQuery | undefined,
        "CommunityActivities",
      );
    },
    getNextPageParam: (lastPage, pages) => {
      const count = lastPage?.communityActivityEvents?.length ?? 0;
      if (count < pageSize) return undefined;
      return pages.length;
    },
    enabled: !!communityId,
    refetchOnWindowFocus: false,
  });

export const useCommunityActivities = (
  communityId: string,
  pageSize = DEFAULT_PAGE_SIZE,
) => useInfiniteQuery(communityActivitiesQueryOptions(communityId, pageSize));
