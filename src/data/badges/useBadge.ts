import { useQuery } from "@tanstack/react-query";
import { badgeQueryOptions } from "./badgeQuery";

export { badgeQueryOptions };

export const useBadge = (id?: string) => useQuery(badgeQueryOptions(id));
