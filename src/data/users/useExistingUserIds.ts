import { useQuery } from "@tanstack/react-query";
import { fetchExistingUserIds } from "./utils";

/** Query key of useExistingUserIds; the ids are lowercased and sorted. */
export const existingUserIdsQueryKey = (addresses: readonly string[]) => [
  "users",
  "existing",
  [...new Set(addresses.map((address) => address.toLowerCase()))].sort(),
];

/**
 * Which of `addresses` have a User in the subgraph, in a single request.
 * Disabled for an empty list.
 */
export const useExistingUserIds = (
  addresses: readonly string[],
  { enabled = true }: { enabled?: boolean } = {},
) => {
  const queryKey = existingUserIdsQueryKey(addresses);
  const ids = queryKey[2] as string[];
  return useQuery({
    queryKey,
    queryFn: () => fetchExistingUserIds(ids),
    enabled: enabled && ids.length > 0,
    // Keep the last answer while a changed list loads, so a Replace button
    // already shown does not blink off when another address is typed.
    placeholderData: (previous) => previous,
  });
};
