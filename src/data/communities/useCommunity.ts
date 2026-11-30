import { useQuery } from "@tanstack/react-query";
import { communityQueryKey } from "./communityQuery";
import { fetchCommunity } from "./utils";

export const useCommunity = (id?: string) => {
  return useQuery({
    queryKey: communityQueryKey(id),
    queryFn: async () => {
      if (!id) throw new Error("Community ID is required");
      return fetchCommunity(id);
    },
    enabled: !!id,
  });
};
