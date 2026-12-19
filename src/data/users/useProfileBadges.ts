"use client";

import { useMemo } from "react";
import { Address, isAddress } from "viem";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { BadgesDocument, BadgesQuery, execute } from "../../../.graphclient";
import { requireGraphData } from "@/lib/graph-response";
import { TEN_MINUTES_IN_MS } from "@/consts/time";
import { BadgeData } from "../badges/types";
import { useAccountBadgeBalances } from "../badges/useBadgeQuantities";
import { useUserQuery } from "./useUserQuery";
import { HOOKED_BADGES_WHERE, mergeProfileBadges } from "./profileBadges";

export type ProfileBadge = BadgeData & { loading?: boolean };

export const HOOKED_BADGES_PAGE_SIZE = 100;

/**
 * Fetches every badge with a non-empty, non-zero hook contract dynamically
 * from the subgraph (no hardcoded badge IDs, no `id_in`).
 */
export const fetchHookedBadges = async (): Promise<ProfileBadge[]> => {
  const res = await execute(BadgesDocument, {
    first: HOOKED_BADGES_PAGE_SIZE,
    skip: 0,
    orderBy: "id",
    orderDirection: "asc",
    where: HOOKED_BADGES_WHERE,
  });
  const { badges } = requireGraphData(
    res.data as BadgesQuery | undefined,
    "Badges",
  );
  // The Badges document does not select hookAddress or createdAt; the profile
  // does not render them, and hookAddress was already filtered to non-zero by
  // the subgraph query.
  return badges.map((badge) => ({
    ...badge,
    hookAddress: "",
    createdAt: "0",
  })) as ProfileBadge[];
};

export const hookedBadgesQueryOptions = (enabled = true) =>
  queryOptions({
    queryKey: ["badges", "hooked"],
    queryFn: fetchHookedBadges,
    enabled,
    staleTime: TEN_MINUTES_IN_MS,
    refetchOnWindowFocus: false,
  });

/** All badges with a non-zero hook contract, discovered dynamically via subgraph. */
export const useHookedBadges = (enabled = true) =>
  useQuery(hookedBadgesQueryOptions(enabled));

/**
 * A profile's badges: the address's own minted badges from the subgraph,
 * plus any hooked badges whose on-chain balance is positive.
 * See profileBadges.ts.
 */
export const useProfileBadges = (address: Address | undefined) => {
  const enabled = !!address && isAddress(address);
  const own = useUserQuery(address);
  const hooked = useHookedBadges(enabled);

  const ownBadges = own.data?.badges as ProfileBadge[] | undefined;
  const hookedBadges = hooked.data;

  const ids = useMemo(
    () =>
      Array.from(
        new Set([
          ...(ownBadges ?? []).map((b) => b.id),
          ...(hookedBadges ?? []).map((b) => b.id),
        ]),
      ),
    [ownBadges, hookedBadges],
  );

  const { balances } = useAccountBadgeBalances(address, ids);

  const badges = useMemo(
    () => mergeProfileBadges(ownBadges ?? [], hookedBadges ?? [], balances),
    [ownBadges, hookedBadges, balances],
  );

  return {
    badges,
    balances,
    isLoading: own.isLoading,
  };
};
