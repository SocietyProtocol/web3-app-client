import { useQuery } from "@tanstack/react-query";
import { Address, isAddress } from "viem";
import { execute, UserDocument, UserQuery } from "../../../.graphclient";
import { requireGraphData } from "@/lib/graph-response";

export const USER_STALE_TIME_MS = 5 * 60 * 1000;

export const useUserQuery = (address?: Address) =>
  useQuery({
    queryKey: ["user", address?.toLowerCase()],
    queryFn: async () => {
      if (!address) {
        return null;
      }

      const res = await execute(UserDocument, {
        id: address.toLowerCase(),
      });

      return requireGraphData(res.data as UserQuery | undefined, "User").user;
    },
    enabled: !!address && isAddress(address),
    // The User document is heavy and ConnectButton mounts it on every page.
    // Transactions invalidate ["user", ...] explicitly, so focus refetches and
    // remount refetches inside a few minutes only re-download the same data.
    staleTime: USER_STALE_TIME_MS,
    refetchOnWindowFocus: false,
  });
