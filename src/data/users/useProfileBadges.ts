"use client";

import { useMemo } from "react";
import { Address } from "viem";
import { useQuery } from "@tanstack/react-query";
import { BadgesDocument, BadgesQuery, execute } from "../../../.graphclient";
import { requireGraphData } from "@/lib/graph-response";
import { useChainVar } from "@/hooks/useChainVar";
import { HOOKED_PROFILE_BADGE_IDS } from "@/consts/badges";
import { contracts } from "@/consts/contracts";
import { TEN_MINUTES_IN_MS } from "@/consts/time";
import { BadgeData } from "../badges/types";
import { useAccountBadgeBalances } from "../badges/useBadgeQuantities";
import { useUserQuery } from "./useUserQuery";
import { mergeProfileBadges, sumAmounts } from "./profileBadges";

type ProfileBadge = BadgeData & { loading?: boolean };

/** The hooked badges (VIP tiers) by id, for their names and images. */
const useHookedBadges = (ids: readonly string[], hookAddress: string) =>
  useQuery({
    queryKey: ["badges", "hooked", ids],
    queryFn: async (): Promise<ProfileBadge[]> => {
      const res = await execute(BadgesDocument, {
        first: ids.length,
        skip: 0,
        orderBy: "id",
        orderDirection: "asc",
        where: { id_in: [...ids] },
      });
      const { badges } = requireGraphData(
        res.data as BadgesQuery | undefined,
        "Badges",
      );
      // The Badges document does not select these two; the profile does
      // not show them.
      return badges.map((badge) => ({
        ...badge,
        hookAddress,
        createdAt: "0",
      })) as ProfileBadge[];
    },
    enabled: ids.length > 0,
    staleTime: TEN_MINUTES_IN_MS,
    refetchOnWindowFocus: false,
  });

/**
 * A profile's badges: the address's own, plus those still held by the
 * wallet that owns it (`wallet`, the old EOA of a Society address), plus
 * the VIP tiers either of them holds on chain. Amounts are the sum over
 * both addresses. See profileBadges.ts.
 */
export const useProfileBadges = (
  address: Address | undefined,
  wallet: Address | undefined,
) => {
  const own = useUserQuery(address);
  const owner = useUserQuery(wallet);
  const hookedIds = useChainVar(HOOKED_PROFILE_BADGE_IDS);
  const vipManager = useChainVar(contracts.vipManager);
  const hooked = useHookedBadges(hookedIds, vipManager);

  const ownBadges = own.data?.badges as ProfileBadge[] | undefined;
  const walletBadges = owner.data?.badges as ProfileBadge[] | undefined;

  const ids = useMemo(
    () =>
      Array.from(
        new Set([
          ...(ownBadges ?? []).map((b) => b.id),
          ...(walletBadges ?? []).map((b) => b.id),
          ...hookedIds,
        ]),
      ),
    [ownBadges, walletBadges, hookedIds],
  );

  const ownAmounts = useAccountBadgeBalances(address, ids);
  const walletAmounts = useAccountBadgeBalances(wallet, ids);

  const merged = useMemo(
    () =>
      mergeProfileBadges(ownBadges ?? [], walletBadges ?? [], hooked.data ?? [], {
        own: ownAmounts.balances,
        wallet: walletAmounts.balances,
      }),
    [ownBadges, walletBadges, hooked.data, ownAmounts.balances, walletAmounts.balances],
  );

  const balances = useMemo(
    () => sumAmounts(ownAmounts.balances, walletAmounts.balances),
    [ownAmounts.balances, walletAmounts.balances],
  );

  return {
    badges: merged.badges,
    onWalletOnly: merged.onWalletOnly,
    balances,
    isLoading: own.isLoading || (!!wallet && owner.isLoading),
  };
};
