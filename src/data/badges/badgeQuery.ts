import { fetchBadge } from "./utils";

/** The key of the Badge query, the same for every badge view. */
export const badgeQueryKey = (id?: string) => ["badge", id] as const;

/**
 * The Badge query of one badge. The badge page fetches it on the server
 * with these options and hands the result to the browser, where useBadge
 * finds it under the same key and does not ask for the badge again.
 *
 * @param id Badge id, as the page address gives it
 */
export const badgeQueryOptions = (id: string) => ({
  queryKey: badgeQueryKey(id),
  queryFn: () => fetchBadge(id),
});
