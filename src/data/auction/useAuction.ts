import { useQuery } from "@tanstack/react-query";
import { fetchAuction } from "./utils";
import { auctionQueryKey } from "./queryKeys";

export const useAuction = (auctionId?: number) =>
  useQuery({
    queryKey: auctionQueryKey(auctionId),
    queryFn: () => {
      if (!auctionId) {
        return undefined;
      }
      return fetchAuction(auctionId);
    },
    enabled: !!auctionId,
    staleTime: Infinity,
    gcTime: Infinity,
    placeholderData: (prev) => prev,
  });
