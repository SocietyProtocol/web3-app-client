import { useQuery } from "@tanstack/react-query";
import { communityQueryOptions } from "./communityQuery";

export { communityQueryOptions };

export const useCommunity = (id?: string) =>
  useQuery(communityQueryOptions(id));
