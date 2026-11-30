import { queryOptions } from "@tanstack/react-query";
import { fetchBadge } from "./utils";

/** The key of the Badge query, the same for every badge view. */
export const badgeQueryKey = (id?: string) => ["badge", id] as const;

/**
 * The Badge query of one badge. The badge page fetches it on the server
 * with these options and hands the result to the browser, where useBadge
 * finds it under the same key and does not ask for the badge again.
 *
 * No refetch on tab focus: badge transactions invalidate ["badge", ...].
 *
 * @param id Badge id, as the page address gives it
 */
export const badgeQueryOptions = (id?: string) =>
  queryOptions({
    queryKey: badgeQueryKey(id),
    queryFn: async () => {
      if (!id) throw new Error("Badge ID is required");
      return fetchBadge(id);
    },
    enabled: !!id,
    refetchOnWindowFocus: false,
  });
