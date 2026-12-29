import { queryOptions, useQuery } from "@tanstack/react-query";
import { Address, isAddress } from "viem";
import { execute, UserDocument, UserQuery } from "../../../.graphclient";
import { requireGraphData } from "@/lib/graph-response";
import { keepSavedProfile } from "./savedProfile";

// The User document is heavy (badges, managed badges and communities) and is
// mounted on every page through the connect button. Returning to the tab must
// not refetch it: transactions that change a user invalidate ["user", ...].
export const userQueryOptions = (address?: Address) =>
  queryOptions({
    queryKey: ["user", address?.toLowerCase()],
    queryFn: async () => {
      if (!address) {
        return null;
      }

      const res = await execute(UserDocument, {
        id: address.toLowerCase(),
      });

      return keepSavedProfile(
        address,
        requireGraphData(res.data as UserQuery | undefined, "User").user,
      );
    },
    enabled: !!address && isAddress(address),
    refetchOnWindowFocus: false,
  });

export const useUserQuery = (address?: Address) =>
  useQuery(userQueryOptions(address));
