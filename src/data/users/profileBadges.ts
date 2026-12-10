/**
 * The badges a profile shows. A member's Society address (S) is new, and
 * badges granted before the migration may still sit on the wallet that
 * owns it (E): protocol badges not yet reminted, community badges, and the
 * VIP tiers (counted for whoever locked SPEC, which is E). The profile of
 * S shows all of them, so a holder listed on a badge page finds the badge
 * on the profile it links to.
 */

type Identified = { id: string };

export type BadgeAmounts = ReadonlyMap<string, bigint>;

/** Adds two per-badge amount maps. A badge known in either is known. */
export const sumAmounts = (a: BadgeAmounts, b: BadgeAmounts): BadgeAmounts => {
  if (b.size === 0) return a;
  if (a.size === 0) return b;
  const result = new Map(a);
  for (const [id, amount] of b) {
    result.set(id, (result.get(id) ?? BigInt(0)) + amount);
  }
  return result;
};

export type MergedProfileBadges<T> = {
  badges: T[];
  /** Ids held only by the owner wallet, not by the profile's own address. */
  onWalletOnly: ReadonlySet<string>;
};

/**
 * The profile's own badges first, then the wallet's that the profile does
 * not hold, then hooked badges (VIP) whose contract balance is positive on
 * either address. Each badge appears once.
 */
export const mergeProfileBadges = <T extends Identified>(
  own: readonly T[],
  wallet: readonly T[],
  hooked: readonly T[],
  hookedAmounts: { own: BadgeAmounts; wallet: BadgeAmounts },
): MergedProfileBadges<T> => {
  const seen = new Set<string>();
  const badges: T[] = [];
  const onWalletOnly = new Set<string>();

  for (const badge of own) {
    if (seen.has(badge.id)) continue;
    seen.add(badge.id);
    badges.push(badge);
  }
  for (const badge of wallet) {
    if (seen.has(badge.id)) continue;
    seen.add(badge.id);
    badges.push(badge);
    onWalletOnly.add(badge.id);
  }
  for (const badge of hooked) {
    if (seen.has(badge.id)) continue;
    const ownAmount = hookedAmounts.own.get(badge.id) ?? BigInt(0);
    const walletAmount = hookedAmounts.wallet.get(badge.id) ?? BigInt(0);
    if (ownAmount + walletAmount <= BigInt(0)) continue;
    seen.add(badge.id);
    badges.push(badge);
    if (ownAmount <= BigInt(0)) onWalletOnly.add(badge.id);
  }

  return { badges, onWalletOnly };
};
