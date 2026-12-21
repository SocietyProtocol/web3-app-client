import { SocietyVipManagerABI } from "@/abis/SocietyVipManager";
import { SECONDS_PER_YEAR_BN } from "@/consts/time";
import { LockDuration, TierId } from "./types";

// Pure logic for the tier-based SocietyVipManager contract, kept free of React
// so it can be unit tested.

/** Tier ids as SocietyVipManager numbers them (1 = Bronze, 2 = Silver, 3 = Gold). */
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
  /** Snapshot tier id from locks(); undefined when no tier is stored (tierId === 0). */
  tierId?: TierId;
  amount: bigint;
  unlockTime: bigint;
}

/** The raw locks(address) tuple returned by wagmi: [tierId, amount, unlockTime]. */
export type RawLock = readonly [bigint, bigint, bigint];

export const decodeLock = ([tierNumber, amount, unlockTime]: RawLock): DecodedLock => ({
  tierId: tierIdFromNumber(tierNumber),
  amount,
  unlockTime,
});

export interface LockStatus {
  /** Tokens are held by the contract for this address. */
  hasLock: boolean;
  /** Tokens are held and the unlock time has not passed. */
  isLocked: boolean;
  /** Tokens are held and the unlock time has passed: unlock() pays them out. */
  canClaim: boolean;
  /**
   * The address is an active community representative. The contract stores the
   * community's tier with amount 0, so there is nothing to claim or upgrade,
   * and lock() reverts with LockAlreadyActive until the grant expires.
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
  abi: typeof SocietyVipManagerABI;
  functionName: "lock" | "upgradeTier" | "unlock";
  args: readonly bigint[];
  /** SPEC the VIP manager pulls with transferFrom: the amount to approve. */
  approveAmount: bigint;
}

/**
 * lock(tierId, duration) on SocietyVipManager. The contract pulls tierAmount
 * via transferFrom, so that is the amount approved beforehand.
 */
export const buildLockCall = (
  tierId: TierId,
  tierAmount: bigint,
  durationSeconds: bigint,
): VipCall => ({
  abi: SocietyVipManagerABI,
  functionName: "lock",
  args: [TIER_NUMBER[tierId], durationSeconds],
  approveAmount: tierAmount,
});

/** Higher tiers an active personal lock can upgrade to via upgradeTier(). */
export const getUpgradeTargets = (
  lock: DecodedLock | undefined,
  nowSeconds: bigint,
  tierAmounts: TierAmounts,
): TierId[] => {
  if (!lock) return [];
  if (!getLockStatus(lock, nowSeconds).isLocked) return [];
  // upgradeTier compares amounts (newAmount must exceed the locked amount),
  // not tier ids, so the check here does the same.
  return TIER_ORDER.filter((tier) => {
    const amount = tierAmounts[tier];
    return amount !== undefined && amount > lock.amount;
  });
};

/**
 * upgradeTier(newTierId) on SocietyVipManager. The contract pulls only the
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
    abi: SocietyVipManagerABI,
    functionName: "upgradeTier",
    args: [TIER_NUMBER[targetTierId]],
    approveAmount: targetAmount - lock.amount,
  };
};

export const lockDurationSeconds = (duration: LockDuration): bigint =>
  BigInt(duration) * SECONDS_PER_YEAR_BN;

/**
 * Lock durations accepted by MIN_LOCK_DURATION and MAX_LOCK_DURATION.
 * While either bound is loading, every duration is offered.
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
