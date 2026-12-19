import { describe, expect, it } from "vitest";
import {
  Hex,
  decodeEventLog,
  decodeFunctionData,
  decodeFunctionResult,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionData,
  parseUnits,
  toFunctionSelector,
} from "viem";
import { SocietyVipManagerABI } from "@/abis/SocietyVipManager";
import { SECONDS_PER_DAY_BN, SECONDS_PER_YEAR_BN } from "@/consts/time";
import { LOCK_DURATIONS } from "./consts";
import { LockDuration, TierId } from "./types";
import {
  buildLockCall,
  buildUpgradeCall,
  decodeLock,
  getAllowedDurations,
  getLockStatus,
  getUpgradeTargets,
  TIER_NUMBER,
  tierIdFromNumber,
} from "./vipManager";

// Mainnet tier amounts (bronzeAmount / silverAmount / goldAmount on
// 0x8840...7117): 400k, 2M and 10M SPEC.
const AMOUNTS = {
  [TierId.BRONZE]: parseUnits("400000", 18),
  [TierId.SILVER]: parseUnits("2000000", 18),
  [TierId.GOLD]: parseUnits("10000000", 18),
};
const NOW = BigInt(1_800_000_000);
const LATER = NOW + SECONDS_PER_YEAR_BN;
const EARLIER = NOW - BigInt(1);
const USER = "0x00000000000000000000000000000000000000a1";
const uint3 = [{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }];

describe("SocietyVipManagerABI", () => {
  it("has the tier-based selectors from SocietyVipManager.sol", () => {
    expect(toFunctionSelector("upgradeTier(uint256)")).toBe("0xa744122a");
    expect(
      encodeFunctionData({
        abi: SocietyVipManagerABI,
        functionName: "upgradeTier",
        args: [BigInt(3)],
      }).slice(0, 10),
    ).toBe(toFunctionSelector("upgradeTier(uint256)"));
    expect(
      encodeFunctionData({
        abi: SocietyVipManagerABI,
        functionName: "MAX_LOCK_DURATION",
      }),
    ).toBe(toFunctionSelector("MAX_LOCK_DURATION()"));
  });

  it("decodes locks() as (tierId, amount, unlockTime)", () => {
    const data = encodeAbiParameters(uint3, [
      BigInt(2),
      AMOUNTS[TierId.SILVER],
      LATER,
    ]);
    const result = decodeFunctionResult({
      abi: SocietyVipManagerABI,
      functionName: "locks",
      data,
    });
    expect(result).toEqual([BigInt(2), AMOUNTS[TierId.SILVER], LATER]);
    expect(decodeLock(result)).toEqual({
      tierId: TierId.SILVER,
      amount: AMOUNTS[TierId.SILVER],
      unlockTime: LATER,
    });
  });

  it("decodes the 4-argument TokensLocked and TierUpgraded events", () => {
    const topics = encodeEventTopics({
      abi: SocietyVipManagerABI,
      eventName: "TokensLocked",
      args: { user: USER },
    }) as [Hex, ...Hex[]];
    const locked = decodeEventLog({
      abi: SocietyVipManagerABI,
      topics,
      data: encodeAbiParameters(uint3, [
        BigInt(1),
        AMOUNTS[TierId.BRONZE],
        LATER,
      ]),
    });
    expect(locked.eventName).toBe("TokensLocked");
    expect(locked.args).toMatchObject({
      tierId: BigInt(1),
      amount: AMOUNTS[TierId.BRONZE],
      unlockTime: LATER,
    });

    const upgraded = decodeEventLog({
      abi: SocietyVipManagerABI,
      topics: encodeEventTopics({
        abi: SocietyVipManagerABI,
        eventName: "TierUpgraded",
        args: { user: USER },
      }) as [Hex, ...Hex[]],
      data: encodeAbiParameters(uint3, [
        BigInt(3),
        AMOUNTS[TierId.GOLD],
        LATER,
      ]),
    });
    expect(upgraded.eventName).toBe("TierUpgraded");
    expect(upgraded.args).toMatchObject({
      newTierId: BigInt(3),
      newAmount: AMOUNTS[TierId.GOLD],
      unlockTime: LATER,
    });
  });
});

describe("decodeLock", () => {
  it("leaves tierId undefined for tier 0 (no lock)", () => {
    expect(
      decodeLock([BigInt(0), BigInt(0), BigInt(0)]).tierId,
    ).toBeUndefined();
  });

  it("maps tier numbers both ways", () => {
    for (const tier of [TierId.BRONZE, TierId.SILVER, TierId.GOLD]) {
      expect(tierIdFromNumber(TIER_NUMBER[tier])).toBe(tier);
    }
    expect(tierIdFromNumber(BigInt(4))).toBeUndefined();
  });
});

describe("getLockStatus", () => {
  it("is empty without a lock", () => {
    expect(getLockStatus(undefined, NOW)).toEqual({
      hasLock: false,
      isLocked: false,
      canClaim: false,
      isCommunityGrant: false,
    });
  });

  it("is locked before the unlock time and claimable at or after it", () => {
    const lock = {
      tierId: TierId.BRONZE,
      amount: AMOUNTS[TierId.BRONZE],
      unlockTime: NOW,
    };
    expect(
      getLockStatus({ ...lock, unlockTime: NOW + BigInt(1) }, NOW),
    ).toMatchObject({ hasLock: true, isLocked: true, canClaim: false });
    expect(getLockStatus(lock, NOW)).toMatchObject({
      isLocked: false,
      canClaim: true,
    });
  });

  it("treats a tier with amount 0 as a community grant: nothing to claim", () => {
    const grant = { tierId: TierId.GOLD, amount: BigInt(0), unlockTime: LATER };
    expect(getLockStatus(grant, NOW)).toEqual({
      hasLock: false,
      isLocked: false,
      canClaim: false,
      isCommunityGrant: true,
    });
    expect(getLockStatus({ ...grant, unlockTime: EARLIER }, NOW)).toMatchObject(
      { isCommunityGrant: false, canClaim: false },
    );
  });
});

describe("buildLockCall", () => {
  const duration = BigInt(3) * SECONDS_PER_YEAR_BN;

  it("sends lock(tierId, duration) and approves the tier amount", () => {
    const call = buildLockCall(TierId.SILVER, AMOUNTS[TierId.SILVER], duration);
    expect(call.abi).toBe(SocietyVipManagerABI);
    expect(call.functionName).toBe("lock");
    expect(call.approveAmount).toBe(AMOUNTS[TierId.SILVER]);
    const data = encodeFunctionData({
      abi: SocietyVipManagerABI,
      functionName: "lock",
      args: call.args as [bigint, bigint],
    });
    expect(
      decodeFunctionData({ abi: SocietyVipManagerABI, data }).args,
    ).toEqual([BigInt(2), duration]);
  });
});

describe("upgrade", () => {
  const silverLock = {
    tierId: TierId.SILVER,
    amount: AMOUNTS[TierId.SILVER],
    unlockTime: LATER,
  };

  it("offers the tiers above an active lock", () => {
    expect(getUpgradeTargets(silverLock, NOW, AMOUNTS)).toEqual([TierId.GOLD]);
    expect(
      getUpgradeTargets(
        {
          ...silverLock,
          tierId: TierId.BRONZE,
          amount: AMOUNTS[TierId.BRONZE],
        },
        NOW,
        AMOUNTS,
      ),
    ).toEqual([TierId.SILVER, TierId.GOLD]);
  });

  it("offers nothing at Gold, after expiry, or for a community grant", () => {
    expect(
      getUpgradeTargets(
        { ...silverLock, tierId: TierId.GOLD, amount: AMOUNTS[TierId.GOLD] },
        NOW,
        AMOUNTS,
      ),
    ).toEqual([]);
    expect(
      getUpgradeTargets({ ...silverLock, unlockTime: EARLIER }, NOW, AMOUNTS),
    ).toEqual([]);
    expect(
      getUpgradeTargets({ ...silverLock, amount: BigInt(0) }, NOW, AMOUNTS),
    ).toEqual([]);
  });

  it("approves only the difference and sends upgradeTier(newTierId)", () => {
    const call = buildUpgradeCall(
      silverLock,
      TierId.GOLD,
      AMOUNTS[TierId.GOLD],
    );
    expect(call).toBeDefined();
    expect(call!.approveAmount).toBe(parseUnits("8000000", 18));
    const data = encodeFunctionData({
      abi: SocietyVipManagerABI,
      functionName: "upgradeTier",
      args: call!.args as [bigint],
    });
    expect(data).toBe(
      toFunctionSelector("upgradeTier(uint256)") +
        "0000000000000000000000000000000000000000000000000000000000000003",
    );
  });

  it("builds no call for a target at or below the locked amount", () => {
    expect(
      buildUpgradeCall(silverLock, TierId.BRONZE, AMOUNTS[TierId.BRONZE]),
    ).toBeUndefined();
    expect(
      buildUpgradeCall(silverLock, TierId.SILVER, AMOUNTS[TierId.SILVER]),
    ).toBeUndefined();
  });
});

describe("getAllowedDurations", () => {
  const min = BigInt(30) * SECONDS_PER_DAY_BN;
  const max = BigInt(4 * 365) * SECONDS_PER_DAY_BN;

  it("keeps 1-4 years within the contract's 30 days to 4*365 days", () => {
    expect(getAllowedDurations(LOCK_DURATIONS, min, max)).toEqual(
      LOCK_DURATIONS,
    );
  });

  it("drops durations past MAX_LOCK_DURATION and below MIN_LOCK_DURATION", () => {
    expect(getAllowedDurations(LOCK_DURATIONS, min, max - BigInt(1))).toEqual([
      LockDuration.ONE_YEAR,
      LockDuration.TWO_YEARS,
      LockDuration.THREE_YEARS,
    ]);
    expect(
      getAllowedDurations(
        LOCK_DURATIONS,
        SECONDS_PER_YEAR_BN + BigInt(1),
        undefined,
      ),
    ).toEqual([
      LockDuration.TWO_YEARS,
      LockDuration.THREE_YEARS,
      LockDuration.FOUR_YEARS,
    ]);
  });

  it("offers everything while the bounds load", () => {
    expect(getAllowedDurations(LOCK_DURATIONS, undefined, undefined)).toEqual(
      LOCK_DURATIONS,
    );
  });
});
