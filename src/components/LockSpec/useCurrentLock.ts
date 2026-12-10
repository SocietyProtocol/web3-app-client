"use client";

import { useMemo } from "react";
import { useReadContract } from "wagmi";
import { Address } from "viem";
import { useChainVar } from "@/hooks/useChainVar";
import { contracts, vipManagerVersion } from "@/consts/contracts";
import { SocietyVipManagerABI } from "@/abis/SocietyVipManager";
import { SocietyVipManagerTierABI } from "@/abis/SocietyVipManagerTier";
import { decodeLock, getLockStatus } from "./vipManager";

interface UseCurrentLockParams {
  address?: Address;
}

export const useCurrentLock = ({ address }: UseCurrentLockParams) => {
  const contractAddress = useChainVar(contracts.vipManager!);
  const version = useChainVar(vipManagerVersion);

  // One read, with the ABI of the chain's version: locks() returns
  // (amount, unlockTime) on the amount version and (tierId, amount,
  // unlockTime) on the tier version. It must stay one read: wagmi's query
  // key for a contract read does not include the ABI, so two reads of
  // locks() (one per version) would share a cache entry, and a refetch
  // after a claim could decode with the wrong ABI, fail, and keep the old
  // lock on screen.
  const result = useReadContract({
    address: contractAddress,
    abi:
      version === "tier" ? SocietyVipManagerTierABI : SocietyVipManagerABI,
    functionName: "locks",
    args: address ? [address] : undefined,
    query: {
      enabled: Boolean(address),
      staleTime: 5_000,
    },
  });

  const data = result.data as
    | readonly [bigint, bigint]
    | readonly [bigint, bigint, bigint]
    | undefined;
  const lock = useMemo(() => {
    if (!data) return undefined;
    if (version === "tier") {
      return decodeLock({
        version,
        data: data as readonly [bigint, bigint, bigint],
      });
    }
    return decodeLock({ version, data: data as readonly [bigint, bigint] });
  }, [version, data]);

  // Reads the clock on every render, so a lock that has ended shows as
  // claimable on the next render (a timer would miss an end that passes
  // while the device sleeps).
  // eslint-disable-next-line react-hooks/purity -- see above; a re-render at the lock's end is an app change for its own pull request
  const nowSeconds = BigInt(Math.floor(Date.now() / 1000));
  const status = getLockStatus(lock, nowSeconds);

  return {
    version,
    lock,
    tierId: lock?.tierId,
    amount: lock?.amount,
    unlockTime: lock?.unlockTime,
    nowSeconds,
    ...status,
    isLoading: result.isLoading,
    queryKey: result.queryKey,
  };
};
