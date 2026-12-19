"use client";

import { useMemo } from "react";
import { useReadContract } from "wagmi";
import { Address } from "viem";
import { useChainVar } from "@/hooks/useChainVar";
import { contracts } from "@/consts/contracts";
import { SocietyVipManagerABI } from "@/abis/SocietyVipManager";
import { decodeLock, getLockStatus } from "./vipManager";

interface UseCurrentLockParams {
  address?: Address;
}

export const useCurrentLock = ({ address }: UseCurrentLockParams) => {
  const contractAddress = useChainVar(contracts.vipManager);

  const result = useReadContract({
    address: contractAddress,
    abi: SocietyVipManagerABI,
    functionName: "locks",
    args: address ? [address] : undefined,
    query: {
      enabled: Boolean(address),
      staleTime: 5_000,
    },
  });

  const lock = useMemo(
    () => (result.data ? decodeLock(result.data) : undefined),
    [result.data],
  );

  // Reads the clock on every render, so a lock that has ended shows as
  // claimable on the next render (a timer would miss an end that passes
  // while the device sleeps).
  // eslint-disable-next-line react-hooks/purity -- see above; a re-render at the lock's end is an app change for its own pull request
  const nowSeconds = BigInt(Math.floor(Date.now() / 1000));
  const status = getLockStatus(lock, nowSeconds);

  return {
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
