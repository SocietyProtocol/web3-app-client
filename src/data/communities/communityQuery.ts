import { fetchCommunity } from "./utils";

/** The key of the Community query, the same for every community view. */
export const communityQueryKey = (id?: string) => ["community", id] as const;

/**
 * The Community query of one community. The community page fetches it on
 * the server with these options and hands the result to the browser,
 * where useCommunity finds it under the same key and does not ask again.
 *
 * @param id Community id, as the page address gives it
 */
export const communityQueryOptions = (id: string) => ({
  queryKey: communityQueryKey(id),
  queryFn: () => fetchCommunity(id),
});
