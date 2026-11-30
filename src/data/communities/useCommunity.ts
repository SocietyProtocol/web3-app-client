import { queryOptions, useQuery } from "@tanstack/react-query";
import { fetchCommunity } from "./utils";

// No refetch on tab focus: community transactions invalidate ["community", ...].
export const communityQueryOptions = (id?: string) =>
  queryOptions({
    queryKey: ["community", id],
    queryFn: async () => {
      if (!id) throw new Error("Community ID is required");
      return fetchCommunity(id);
    },
    enabled: !!id,
    refetchOnWindowFocus: false,
  });

export const useCommunity = (id?: string) =>
  useQuery(communityQueryOptions(id));
