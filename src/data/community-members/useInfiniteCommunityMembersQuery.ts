import {
  InfiniteData,
  infiniteQueryOptions,
  QueryClient,
  useInfiniteQuery,
  UseInfiniteQueryResult,
  useQueryClient,
} from "@tanstack/react-query";
import { CommunityMembersQueryOptions } from "./types";
import { fetchCommunityMembers, mergeOptions } from "./utils";
import { ROWS_PER_PAGE } from "./consts";
import { CommunityMembersQuery } from "../../../.graphclient";
import { TEN_MINUTES_IN_MS } from "@/consts/time";

export type CommunityMembersInfiniteQuery = CommunityMembersQuery & {
  hasMore: boolean;
};

/**
 * Options of the paged member list. Each page fetches its own
 * CommunityMembers; a search's name-match lookup comes from the query
 * cache, so further pages and sort changes do not repeat it.
 */
export const infiniteCommunityMembersQueryOptions = (
  queryClient: QueryClient,
  options?: Omit<CommunityMembersQueryOptions, "skip">,
) => {
  const mergedOptions = mergeOptions(options);
  const queryFn = async ({
    pageParam,
  }: {
    pageParam: number;
  }): Promise<CommunityMembersInfiniteQuery> => {
    const result = await fetchCommunityMembers(
      {
        ...mergedOptions,
        pageSize: ROWS_PER_PAGE + 1, // Fetch one extra item to determine if there's a next page
        skip: pageParam * ROWS_PER_PAGE,
      },
      queryClient,
    );

    // Slice off the sentinel row so consumers always get at most ROWS_PER_PAGE items
    return {
      ...result,
      communityMemberships: result.communityMemberships.slice(0, ROWS_PER_PAGE),
      hasMore: result.communityMemberships.length > ROWS_PER_PAGE,
    };
  };

  return infiniteQueryOptions<
    CommunityMembersInfiniteQuery,
    Error,
    InfiniteData<CommunityMembersInfiniteQuery, number>,
    readonly unknown[],
    number
  >({
    queryKey: ["community-members-infinite", mergedOptions],
    queryFn,
    initialPageParam: 0,
    getNextPageParam: (lastPage, _allPages) => {
      return lastPage.hasMore ? _allPages.length : undefined;
    },
    enabled: !!options?.communityId,
    placeholderData: (prev) => prev,
    gcTime: TEN_MINUTES_IN_MS,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
};

export const useInfiniteCommunityMembersQuery = (
  options?: Omit<CommunityMembersQueryOptions, "skip">,
): UseInfiniteQueryResult<
  InfiniteData<CommunityMembersInfiniteQuery, number>,
  Error
> => {
  const queryClient = useQueryClient();

  return useInfiniteQuery(
    infiniteCommunityMembersQueryOptions(queryClient, options),
  );
};
