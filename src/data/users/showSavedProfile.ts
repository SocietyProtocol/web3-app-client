import { QueryClient } from "@tanstack/react-query";
import { Address } from "viem";
import { UserQuery } from "../../../.graphclient";
import { NAME_MATCH_QUERY_KEY_PREFIX } from "@/data/community-members/queryKeys";
import { refetchUntilMetadata } from "@/data/refetchUntilMetadata";
import { fetchPersistedQuery } from "@/hooks/useWaitForSubgraphSync";
import { requireGraphData } from "@/lib/graph-response";
import {
  hasSavedProfile,
  keepSavedProfile,
  rememberSavedProfile,
  type SavedProfile,
  type SavedProfileEntry,
} from "./savedProfile";
import { userQueryOptions } from "./useUserQuery";

type User = UserQuery["user"];

/**
 * Shows a profile whose transaction has succeeded at once, and refetches
 * the user until the subgraph has it too.
 */
export async function showSavedProfile(
  queryClient: QueryClient,
  address: Address,
  saved: SavedProfile,
  { justRefetched }: { justRefetched: boolean },
) {
  const { queryKey } = userQueryOptions(address);
  const shown = queryClient.getQueryData<User>(queryKey);
  const entry: SavedProfileEntry = {
    saved,
    // A user refetched after the save no longer tells what was there before.
    before: justRefetched ? null : shown?.metadata,
    waiting: true,
  };
  rememberSavedProfile(address, entry);
  if (shown) {
    queryClient.setQueryData<User>(queryKey, keepSavedProfile(address, shown));
  }

  await refetchUntilMetadata<User>({
    queryClient,
    queryKey,
    fetchData: async (signal) => {
      const body = await fetchPersistedQuery<UserQuery>(
        "User",
        { id: address.toLowerCase() },
        signal,
      );
      return requireGraphData(body?.data, "User").user;
    },
    refetched: justRefetched ? shown : undefined,
    hasSavedMetadata: (user) => hasSavedProfile(user, entry),
    whilePending: (user) => keepSavedProfile(address, user) ?? undefined,
    queryKeysToInvalidate: [["users"], [...NAME_MATCH_QUERY_KEY_PREFIX]],
  });
  entry.waiting = false;
}
