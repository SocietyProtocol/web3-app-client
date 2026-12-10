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
import { SocietyVipManagerTierABI } from "@/abis/SocietyVipManagerTier";
import { vipManagerVersion } from "@/consts/contracts";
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

describe("vipManagerVersion", () => {
  it("is amount-based on Sepolia and tier-based on mainnet", () => {
    expect(vipManagerVersion).toEqual({ sepolia: "amount", mainnet: "tier" });
  });
});

describe("tier ABI", () => {
  it("has the selectors found in the mainnet implementation's bytecode", () => {
    // 0xA079...a9e6 contains these; the amount-based Sepolia implementation
    // has no upgradeTier or MAX_LOCK_DURATION.
    expect(toFunctionSelector("upgradeTier(uint256)")).toBe("0xa744122a");
    expect(
      encodeFunctionData({
        abi: SocietyVipManagerTierABI,
        functionName: "upgradeTier",
        args: [BigInt(3)],
      }).slice(0, 10),
    ).toBe(toFunctionSelector("upgradeTier(uint256)"));
    expect(
      encodeFunctionData({
        abi: SocietyVipManagerTierABI,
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
      abi: SocietyVipManagerTierABI,
      functionName: "locks",
      data,
    });
    expect(result).toEqual([BigInt(2), AMOUNTS[TierId.SILVER], LATER]);
    expect(decodeLock({ version: "tier", data: result })).toEqual({
      tierId: TierId.SILVER,
      amount: AMOUNTS[TierId.SILVER],
      unlockTime: LATER,
    });
  });

  it("decodes the 4-argument TokensLocked and TierUpgraded events", () => {
    const topics = encodeEventTopics({
      abi: SocietyVipManagerTierABI,
      eventName: "TokensLocked",
      args: { user: USER },
    }) as [Hex, ...Hex[]];
    const locked = decodeEventLog({
      abi: SocietyVipManagerTierABI,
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

    const oldTopic = encodeEventTopics({
      abi: SocietyVipManagerABI,
      eventName: "TokensLocked",
    })[0];
    expect(topics[0]).not.toBe(oldTopic);

    const upgraded = decodeEventLog({
      abi: SocietyVipManagerTierABI,
      topics: encodeEventTopics({
        abi: SocietyVipManagerTierABI,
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
  });
});

describe("decodeLock", () => {
  it("reads (amount, unlockTime) on the amount version, with no tier", () => {
    expect(
      decodeLock({
        version: "amount",
        data: [AMOUNTS[TierId.GOLD], LATER],
      }),
    ).toEqual({ amount: AMOUNTS[TierId.GOLD], unlockTime: LATER });
  });

  it("leaves tierId undefined for tier 0 (no lock)", () => {
    expect(
      decodeLock({ version: "tier", data: [BigInt(0), BigInt(0), BigInt(0)] })
        .tierId,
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
    const lock = { amount: AMOUNTS[TierId.BRONZE], unlockTime: NOW };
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

  it("sends lock(tierId, duration) on the tier version and approves the tier amount", () => {
    const call = buildLockCall(
      "tier",
      TierId.SILVER,
      AMOUNTS[TierId.SILVER],
      duration,
    );
    expect(call.approveAmount).toBe(AMOUNTS[TierId.SILVER]);
    const data = encodeFunctionData({
      abi: SocietyVipManagerTierABI,
      functionName: "lock",
      args: call.args as [bigint, bigint],
    });
    expect(
      decodeFunctionData({ abi: SocietyVipManagerTierABI, data }).args,
    ).toEqual([BigInt(2), duration]);
  });

  it("sends lock(amount, duration) on the amount version", () => {
    const call = buildLockCall(
      "amount",
      TierId.SILVER,
      AMOUNTS[TierId.SILVER],
      duration,
    );
    expect(call.abi).toBe(SocietyVipManagerABI);
    expect(call.args).toEqual([AMOUNTS[TierId.SILVER], duration]);
    expect(call.approveAmount).toBe(AMOUNTS[TierId.SILVER]);
  });

  it("encodes to the same selector on both versions, so the ABI choice is what matters", () => {
    const tier = buildLockCall(
      "tier",
      TierId.GOLD,
      AMOUNTS[TierId.GOLD],
      duration,
    );
    const amount = buildLockCall(
      "amount",
      TierId.GOLD,
      AMOUNTS[TierId.GOLD],
      duration,
    );
    const encode = (c: typeof tier) =>
      encodeFunctionData({
        abi: c.abi,
        functionName: "lock",
        args: c.args as [bigint, bigint],
      });
    expect(encode(tier).slice(0, 10)).toBe(encode(amount).slice(0, 10));
    expect(encode(tier)).not.toBe(encode(amount));
  });
});

describe("upgrade", () => {
  const silverLock = {
    tierId: TierId.SILVER,
    amount: AMOUNTS[TierId.SILVER],
    unlockTime: LATER,
  };

  it("offers the tiers above an active lock on the tier version", () => {
    expect(getUpgradeTargets("tier", silverLock, NOW, AMOUNTS)).toEqual([
      TierId.GOLD,
    ]);
    expect(
      getUpgradeTargets(
        "tier",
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

  it("offers nothing at Gold, after expiry, for a community grant or on the amount version", () => {
    expect(
      getUpgradeTargets(
        "tier",
        { ...silverLock, tierId: TierId.GOLD, amount: AMOUNTS[TierId.GOLD] },
        NOW,
        AMOUNTS,
      ),
    ).toEqual([]);
    expect(
      getUpgradeTargets(
        "tier",
        { ...silverLock, unlockTime: EARLIER },
        NOW,
        AMOUNTS,
      ),
    ).toEqual([]);
    expect(
      getUpgradeTargets(
        "tier",
        { ...silverLock, amount: BigInt(0) },
        NOW,
        AMOUNTS,
      ),
    ).toEqual([]);
    expect(getUpgradeTargets("amount", silverLock, NOW, AMOUNTS)).toEqual([]);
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
      abi: SocietyVipManagerTierABI,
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

  it("keeps 1-4 years within the tier contract's 30 days to 4*365 days", () => {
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

  it("offers everything while the bounds load or when there is no maximum", () => {
    expect(getAllowedDurations(LOCK_DURATIONS, undefined, undefined)).toEqual(
      LOCK_DURATIONS,
    );
  });
});
