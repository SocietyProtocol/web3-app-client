import { zeroAddress } from "viem";
import type { Badge_filter } from "../../../.graphclient";

/**
 * The badges a profile shows: the address's minted badges from the subgraph,
 * followed by hooked badges (such as VIP tiers) whose on-chain balance is
 * positive. Hooked badges are never minted, so the subgraph lists no holders
 * for them; instead they are discovered dynamically via `hookAddress_not`.
 */

/**
 * Subgraph filter matching every badge with a non-empty, non-zero hook
 * contract. Discovers hooked badges dynamically on any network without
 * hardcoding badge IDs.
 */
export const HOOKED_BADGES_WHERE: Badge_filter = {
  and: [{ hookAddress_not: "0x" }, { hookAddress_not: zeroAddress }],
};

type Identified = { id: string };

export type BadgeAmounts = ReadonlyMap<string, bigint>;

/**
 * The profile's own badges first, then hooked badges whose contract balance
 * is positive for this address. Each badge appears once.
 */
export const mergeProfileBadges = <T extends Identified>(
  own: readonly T[],
  hooked: readonly T[],
  hookedAmounts: BadgeAmounts,
): T[] => {
  const seen = new Set<string>();
  const badges: T[] = [];

  for (const badge of own) {
    if (seen.has(badge.id)) continue;
    seen.add(badge.id);
    badges.push(badge);
  }
  for (const badge of hooked) {
    if (seen.has(badge.id)) continue;
    const amount = hookedAmounts.get(badge.id) ?? BigInt(0);
    if (amount <= BigInt(0)) continue;
    seen.add(badge.id);
    badges.push(badge);
  }

  return badges;
};
