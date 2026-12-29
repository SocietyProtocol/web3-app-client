import { QueryClient } from "@tanstack/react-query";
import { Address } from "viem";
import { UserQuery } from "../../../.graphclient";
import { NAME_MATCH_QUERY_KEY_PREFIX } from "@/data/community-members/queryKeys";
import { refetchUntilMetadata } from "@/data/refetchUntilMetadata";
import { fetchPersistedQuery } from "@/hooks/useWaitForSubgraphSync";
import { hydrateMetadata, requireGraphData } from "@/lib/graph-response";
import { userQueryOptions } from "./useUserQuery";

type User = UserQuery["user"];

/** The profile as it was written to the metadata file. */
export interface SavedProfile {
  name?: string | null;
  bio?: string | null;
  imageUrl: string | null;
}

/** The user as the User query answers once the subgraph has the saved file. */
const withSavedProfile = (user: User, saved: SavedProfile): User =>
  user &&
  hydrateMetadata({
    ...user,
    name: null,
    bio: null,
    imageUrl: null,
    metadata: {
      name: saved.name ?? null,
      bio: saved.bio || null,
      imageUrl: saved.imageUrl,
    },
  });

// The User query does not name the metadata file, so its content has to tell.
const hasSavedProfile = (user: User, saved: SavedProfile) =>
  !!user?.metadata &&
  (user.metadata.name || null) === (saved.name || null) &&
  (user.metadata.bio || null) === (saved.bio || null) &&
  // /api/graphql may fill in a picture where the file has none.
  (!saved.imageUrl || user.metadata.imageUrl === saved.imageUrl);

/**
 * Shows a profile whose transaction has succeeded at once, and refetches
 * the user until the subgraph has it too.
 */
export function showSavedProfile(
  queryClient: QueryClient,
  address: Address,
  saved: SavedProfile,
) {
  const { queryKey } = userQueryOptions(address);
  queryClient.setQueryData<User>(
    queryKey,
    (user) => user && withSavedProfile(user, saved),
  );

  return refetchUntilMetadata<User>({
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
    hasSavedMetadata: (user) => hasSavedProfile(user, saved),
    // Other metadata than the saved one is from before the save, or from a
    // later one that has its own wait: neither replaces what is shown.
    whilePending: (user) =>
      user && !user.metadata ? withSavedProfile(user, saved) : undefined,
    queryKeysToInvalidate: [["users"], [...NAME_MATCH_QUERY_KEY_PREFIX]],
  });
}
