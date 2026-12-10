import { SocietyVipManagerABI } from "@/abis/SocietyVipManager";
import { SocietyVipManagerTierABI } from "@/abis/SocietyVipManagerTier";
import { VipManagerVersion } from "@/consts/contracts";
import { SECONDS_PER_YEAR_BN } from "@/consts/time";
import { LockDuration, TierId } from "./types";

// Per-version logic for SocietyVipManager, kept free of React so it can be
// unit tested. See vipManagerVersion in src/consts/contracts.ts for what
// each version is and where it is deployed.

/** Tier ids as the tier-based contract numbers them (1 = Bronze, 2 = Silver, 3 = Gold). */
export const TIER_NUMBER: Record<TierId, bigint> = {
  [TierId.BRONZE]: BigInt(1),
  [TierId.SILVER]: BigInt(2),
  [TierId.GOLD]: BigInt(3),
};

const TIER_ORDER: TierId[] = [TierId.BRONZE, TierId.SILVER, TierId.GOLD];

export const tierIdFromNumber = (n: bigint): TierId | undefined =>
  TIER_ORDER.find((tier) => TIER_NUMBER[tier] === n);

export type TierAmounts = Partial<Record<TierId, bigint>>;

export interface DecodedLock {
  /** Set by the tier version; undefined on the amount version or when no tier is stored. */
  tierId?: TierId;
  amount: bigint;
  unlockTime: bigint;
}

/** The raw locks(address) result of each version, as wagmi returns it. */
export type RawLock =
  | { version: "amount"; data: readonly [bigint, bigint] }
  | { version: "tier"; data: readonly [bigint, bigint, bigint] };

export const decodeLock = (raw: RawLock): DecodedLock => {
  if (raw.version === "tier") {
    const [tierNumber, amount, unlockTime] = raw.data;
    return { tierId: tierIdFromNumber(tierNumber), amount, unlockTime };
  }
  const [amount, unlockTime] = raw.data;
  return { amount, unlockTime };
};

export interface LockStatus {
  /** Tokens are held by the contract for this address. */
  hasLock: boolean;
  /** Tokens are held and the unlock time has not passed. */
  isLocked: boolean;
  /** Tokens are held and the unlock time has passed: unlock() pays them out. */
  canClaim: boolean;
  /**
   * Tier version only: the address is a community representative. The
   * contract stores the community's tier with amount 0, so there is nothing
   * to claim or upgrade, and lock() reverts with LockAlreadyActive until the
   * grant expires.
   */
  isCommunityGrant: boolean;
}

export const getLockStatus = (
  lock: DecodedLock | undefined,
  nowSeconds: bigint,
): LockStatus => {
  if (!lock) {
    return {
      hasLock: false,
      isLocked: false,
      canClaim: false,
      isCommunityGrant: false,
    };
  }
  const hasLock = lock.amount > BigInt(0);
  const active = lock.unlockTime > nowSeconds;
  return {
    hasLock,
    isLocked: hasLock && active,
    canClaim: hasLock && !active,
    isCommunityGrant: !hasLock && lock.tierId !== undefined && active,
  };
};

export interface VipCall {
  abi: typeof SocietyVipManagerABI | typeof SocietyVipManagerTierABI;
  functionName: "lock" | "upgradeTier" | "unlock";
  args: readonly bigint[];
  /** SPEC the VIP manager pulls with transferFrom: the amount to approve. */
  approveAmount: bigint;
}

/**
 * The lock call for the selected tier. The amount version takes the token
 * amount, the tier version the tier id; both transfer the tier amount.
 */
export const buildLockCall = (
  version: VipManagerVersion,
  tierId: TierId,
  tierAmount: bigint,
  durationSeconds: bigint,
): VipCall => {
  if (version === "tier") {
    return {
      abi: SocietyVipManagerTierABI,
      functionName: "lock",
      args: [TIER_NUMBER[tierId], durationSeconds],
      approveAmount: tierAmount,
    };
  }
  return {
    abi: SocietyVipManagerABI,
    functionName: "lock",
    args: [tierAmount, durationSeconds],
    approveAmount: tierAmount,
  };
};

/** Tiers an active lock can move up to: only the tier version has upgradeTier. */
export const getUpgradeTargets = (
  version: VipManagerVersion,
  lock: DecodedLock | undefined,
  nowSeconds: bigint,
  tierAmounts: TierAmounts,
): TierId[] => {
  if (version !== "tier" || !lock) return [];
  if (!getLockStatus(lock, nowSeconds).isLocked) return [];
  // upgradeTier compares amounts (newAmount must exceed the locked amount),
  // not tier ids, so the check here does the same.
  return TIER_ORDER.filter((tier) => {
    const amount = tierAmounts[tier];
    return amount !== undefined && amount > lock.amount;
  });
};

/**
 * upgradeTier(newTierId) on the tier version. The contract pulls only the
 * difference between the new tier amount and the locked amount, so that is
 * what gets approved. The unlock time does not change.
 */
export const buildUpgradeCall = (
  lock: DecodedLock,
  targetTierId: TierId,
  targetAmount: bigint,
): VipCall | undefined => {
  if (targetAmount <= lock.amount) return undefined;
  return {
    abi: SocietyVipManagerTierABI,
    functionName: "upgradeTier",
    args: [TIER_NUMBER[targetTierId]],
    approveAmount: targetAmount - lock.amount,
  };
};

export const lockDurationSeconds = (duration: LockDuration): bigint =>
  BigInt(duration) * SECONDS_PER_YEAR_BN;

/**
 * The lock durations the contract accepts. MIN_LOCK_DURATION exists on both
 * versions; MAX_LOCK_DURATION only on the tier version (undefined means no
 * upper bound). While the bounds are loading every duration is offered.
 */
export const getAllowedDurations = (
  durations: LockDuration[],
  minSeconds: bigint | undefined,
  maxSeconds: bigint | undefined,
): LockDuration[] =>
  durations.filter((duration) => {
    const seconds = lockDurationSeconds(duration);
    if (minSeconds !== undefined && seconds < minSeconds) return false;
    if (maxSeconds !== undefined && seconds > maxSeconds) return false;
    return true;
  });
