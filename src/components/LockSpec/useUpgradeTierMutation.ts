"use client";

import { useMemo } from "react";
import { Address } from "viem";
import { useAccount } from "wagmi";
import { capturePostHogEvent } from "@/lib/posthog";
import { QueryKey } from "@tanstack/react-query";
import { TierId } from "./types";
import { buildUpgradeCall, DecodedLock } from "./vipManager";
import { useVipCallWithApproval } from "./useVipCallWithApproval";

interface UseUpgradeTierMutationParams {
  lock?: DecodedLock;
  targetTierId?: TierId;
  targetAmount?: bigint;
  tokenAddress?: Address;
  queryKeysToInvalidateOnSuccess?: QueryKey[];
  onSuccess?: () => void;
  onError?: (error: unknown) => void;
  enabled?: boolean;
}

/** upgradeTier(newTierId) on the tier-based VIP manager, after approving the top-up. */
export const useUpgradeTierMutation = ({
  lock,
  targetTierId,
  targetAmount,
  tokenAddress,
  queryKeysToInvalidateOnSuccess,
  onSuccess,
  onError,
  enabled = true,
}: UseUpgradeTierMutationParams) => {
  const { address } = useAccount();

  const call = useMemo(
    () =>
      lock && targetTierId !== undefined && targetAmount !== undefined
        ? buildUpgradeCall(lock, targetTierId, targetAmount)
        : undefined,
    [lock, targetTierId, targetAmount],
  );

  return useVipCallWithApproval({
    call,
    tokenAddress,
    queryKeysToInvalidateOnSuccess,
    onSuccess: (transactionReceipt) => {
      capturePostHogEvent("spec_tier_upgraded", {
        wallet_address: address?.toLowerCase(),
        from_tier: lock?.tierId,
        tier: targetTierId,
        top_up_amount: call?.approveAmount,
        token_address: tokenAddress,
        tx_hash: transactionReceipt.transactionHash,
      });
      onSuccess?.();
    },
    onError,
    enabled,
  });
};
