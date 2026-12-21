import { queryOptions } from "@tanstack/react-query";
import { fetchCommunity } from "./utils";

/** The key of the Community query, the same for every community view. */
export const communityQueryKey = (id?: string) => ["community", id] as const;

/**
 * The Community query of one community. The community page fetches it on
 * the server with these options and hands the result to the browser,
 * where useCommunity finds it under the same key and does not ask again.
 *
 * No refetch on tab focus: community transactions invalidate
 * ["community", ...].
 *
 * @param id Community id, as the page address gives it
 */
export const communityQueryOptions = (id?: string) =>
  queryOptions({
    queryKey: communityQueryKey(id),
    queryFn: async () => {
      if (!id) throw new Error("Community ID is required");
      return fetchCommunity(id);
    },
    enabled: !!id,
    refetchOnWindowFocus: false,
  });
