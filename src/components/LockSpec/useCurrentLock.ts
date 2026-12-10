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

  // One read per version, only the one matching the chain is enabled:
  // locks() returns (amount, unlockTime) on the amount version and
  // (tierId, amount, unlockTime) on the tier version.
  const amountResult = useReadContract({
    address: contractAddress,
    abi: SocietyVipManagerABI,
    functionName: "locks",
    args: address ? [address] : undefined,
    query: {
      enabled: Boolean(address) && version === "amount",
      staleTime: 5_000,
    },
  });

  const tierResult = useReadContract({
    address: contractAddress,
    abi: SocietyVipManagerTierABI,
    functionName: "locks",
    args: address ? [address] : undefined,
    query: {
      enabled: Boolean(address) && version === "tier",
      staleTime: 5_000,
    },
  });

  const result = version === "tier" ? tierResult : amountResult;

  const tierData = tierResult.data;
  const amountData = amountResult.data;
  const lock = useMemo(() => {
    if (version === "tier") {
      return tierData ? decodeLock({ version, data: tierData }) : undefined;
    }
    return amountData ? decodeLock({ version, data: amountData }) : undefined;
  }, [version, tierData, amountData]);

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
