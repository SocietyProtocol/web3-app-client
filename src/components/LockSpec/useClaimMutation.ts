"use client";

import { useCallback } from "react";
import { useAccount } from "wagmi";
import { useChainVar } from "@/hooks/useChainVar";
import { contracts } from "@/consts/contracts";
import { useTransaction } from "@/hooks/useTransaction";
import { useBalanceOf } from "@/hooks/erc20/useBalanceOf";
import { SocietyVipManagerABI } from "@/abis/SocietyVipManager";
import { SocietyVipManagerTierABI } from "@/abis/SocietyVipManagerTier";
import { useCurrentLock } from "./useCurrentLock";
import { useLockParameters } from "./useLockParameters";
import { capturePostHogEvent } from "@/lib/posthog";

interface UseClaimMutationParams {
  enabled?: boolean;
  onSuccess?: () => void;
  onError?: (error: unknown) => void;
}

export const useClaimMutation = ({
  enabled = true,
  onSuccess,
  onError,
}: UseClaimMutationParams = {}) => {
  const { address } = useAccount();
  const contractAddress = useChainVar(contracts.vipManager!);
  const { stakingToken: tokenAddress } = useLockParameters();

  const specBalance = useBalanceOf({ address, tokenAddress });
  const currentLock = useCurrentLock({ address });

  const isEnabled = enabled && currentLock.canClaim;

  const transaction = useTransaction({
    address: contractAddress,
    // unlock() is the same on both versions; the ABI matching the chain's
    // version decodes its revert errors.
    abi:
      currentLock.version === "tier"
        ? SocietyVipManagerTierABI
        : SocietyVipManagerABI,
    functionName: "unlock",
    args: [],
    enabled: isEnabled,
    simulate: isEnabled,
    queryKeysToInvalidateOnSuccess: [
      specBalance.queryKey,
      currentLock.queryKey,
    ],
    onSuccess: (receipt) => {
      capturePostHogEvent("spec_claimed", {
        wallet_address: address?.toLowerCase(),
        tx_hash: receipt.transactionHash,
        locked_amount: currentLock.amount?.toString(),
        tier: currentLock.tierId,
        unlock_time: currentLock.unlockTime?.toString(),
      });
      onSuccess?.();
    },
    onError,
  });

  const claim = useCallback(async () => {
    if (transaction.isLoading || transaction.isSyncing) return;
    await transaction.execute();
  }, [transaction]);

  const isMutating = transaction.isExecuting || transaction.isLoading;

  return {
    mutate: claim,
    reset: transaction.reset,
    isTransactionPending: transaction.isLoading,
    isWritingContract: transaction.isExecuting,
    isTransactionConfirmed: transaction.isSuccess,
    isError: transaction.isError,
    isSyncing: transaction.isSyncing,
    isMutating,
    simulation: transaction.simulation,
    routeKind: transaction.routeKind,
    gas: transaction.gas,
    gasLoading: transaction.gasLoading,
    gasError: transaction.gasError,
  };
};
