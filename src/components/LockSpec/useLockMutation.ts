"use client";

import { useMemo } from "react";
import { Address } from "viem";
import { useAccount } from "wagmi";
import { capturePostHogEvent } from "@/lib/posthog";
import { QueryKey } from "@tanstack/react-query";
import { TierId } from "./types";
import { buildLockCall } from "./vipManager";
import { useVipCallWithApproval } from "./useVipCallWithApproval";

interface UseLockMutationParams {
  tierId: TierId;
  /** The tier's amount read from the contract; approved before lock(). */
  amount?: bigint;
  durationInSeconds?: bigint;
  tokenAddress?: Address;
  queryKeysToInvalidateOnSuccess?: QueryKey[];
  onSuccess?: () => void;
  onError?: (error: unknown) => void;
  enabled?: boolean;
}

export const useLockMutation = ({
  tierId,
  amount,
  durationInSeconds,
  tokenAddress,
  queryKeysToInvalidateOnSuccess,
  onSuccess,
  onError,
  enabled = true,
}: UseLockMutationParams) => {
  const { address } = useAccount();

  const call = useMemo(
    () =>
      amount !== undefined && durationInSeconds !== undefined
        ? buildLockCall(tierId, amount, durationInSeconds)
        : undefined,
    [tierId, amount, durationInSeconds],
  );

  const transaction = useVipCallWithApproval({
    call,
    tokenAddress,
    queryKeysToInvalidateOnSuccess,
    onSuccess: (transactionReceipt) => {
      capturePostHogEvent("spec_locked", {
        wallet_address: address?.toLowerCase(),
        amount,
        tier: tierId,
        duration_seconds: durationInSeconds,
        token_address: tokenAddress,
        tx_hash: transactionReceipt.transactionHash,
      });

      onSuccess?.();
    },
    onError,
    enabled,
  });

  return { ...transaction, lockReceipt: transaction.txReceipt };
};
