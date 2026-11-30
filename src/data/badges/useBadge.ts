import { queryOptions, useQuery } from "@tanstack/react-query";
import { fetchBadge } from "./utils";

// No refetch on tab focus: badge transactions invalidate ["badge", ...].
export const badgeQueryOptions = (id?: string) =>
  queryOptions({
    queryKey: ["badge", id],
    queryFn: async () => {
      if (!id) throw new Error("Badge ID is required");
      return fetchBadge(id);
    },
    enabled: !!id,
    refetchOnWindowFocus: false,
  });

export const useBadge = (id?: string) => useQuery(badgeQueryOptions(id));
