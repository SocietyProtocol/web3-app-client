import { useQuery } from "@tanstack/react-query";
import { badgeQueryKey } from "./badgeQuery";
import { fetchBadge } from "./utils";

export const useBadge = (id?: string) => {
  return useQuery({
    queryKey: badgeQueryKey(id),
    queryFn: async () => {
      if (!id) throw new Error("Badge ID is required");
      return fetchBadge(id);
    },
    enabled: !!id,
  });
};
