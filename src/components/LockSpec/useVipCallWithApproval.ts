"use client";

import { useCallback } from "react";
import { Address, TransactionReceipt } from "viem";
import { useAccount } from "wagmi";
import { useSnackbar } from "notistack";
import { useChainVar } from "@/hooks/useChainVar";
import { contracts } from "@/consts/contracts";
import { useTransactionWithApproval } from "@/hooks/useTransactionWithApproval";
import { useBalanceOf } from "@/hooks/erc20/useBalanceOf";
import { QueryKey } from "@tanstack/react-query";
import { VipCall } from "./vipManager";

interface UseVipCallWithApprovalParams {
  /** undefined while the call's inputs are loading. */
  call?: VipCall;
  tokenAddress?: Address;
  queryKeysToInvalidateOnSuccess?: QueryKey[];
  onSuccess?: (receipt: TransactionReceipt) => void;
  onError?: (error: unknown) => void;
  enabled?: boolean;
}

/**
 * Approves call.approveAmount of the staking token to the VIP manager, then
 * sends the call (lock or upgradeTier). Sent from the connected owner
 * wallet, like every VIP manager call: the lock belongs to that address.
 */
export const useVipCallWithApproval = ({
  call,
  tokenAddress,
  queryKeysToInvalidateOnSuccess = [],
  onSuccess,
  onError,
  enabled = true,
}: UseVipCallWithApprovalParams) => {
  const { address } = useAccount();
  const { enqueueSnackbar } = useSnackbar();

  const contractAddress = useChainVar(contracts.vipManager!);
  const specBalance = useBalanceOf({ address, tokenAddress });

  const isEnabled = enabled && call !== undefined && tokenAddress !== undefined;

  const transaction = useTransactionWithApproval({
    tokenAddress,
    spenderAddress: contractAddress,
    amount: call?.approveAmount,
    address: contractAddress,
    abi: call?.abi,
    functionName: call?.functionName,
    args: call ? [...call.args] : undefined,
    queryKeysToInvalidateOnSuccess: [
      specBalance.queryKey,
      ...queryKeysToInvalidateOnSuccess,
    ],
    onSuccess,
    onError,
    enabled: isEnabled,
    autoExecute: true,
  });

  const mutate = useCallback(async () => {
    if (
      transaction.isExecuting ||
      transaction.isLoading ||
      transaction.isSyncing
    ) {
      return;
    }

    if (!isEnabled) {
      enqueueSnackbar("Missing required lock parameters", { variant: "error" });
      return;
    }

    await transaction.execute();
  }, [isEnabled, transaction, enqueueSnackbar]);

  const isMutating =
    transaction.isApproving || transaction.isExecuting || transaction.isLoading;

  const active = transaction.approveRequired
    ? transaction.approvalTransaction
    : transaction.mainTransaction;

  return {
    mutate,
    reset: transaction.reset,
    isTransactionPending: transaction.isLoading,
    isApproving: transaction.isApproving,
    isWritingContract: transaction.isExecuting,
    isTransactionConfirmed: transaction.isSuccess,
    isError: transaction.isError,
    isSyncing: transaction.isSyncing,
    isMutating,
    approveRequired: transaction.approveRequired,
    txReceipt: transaction.txReceipt,
    approveReceipt: transaction.approveReceipt,
    simulation: active.simulation,
    routeKind: active.routeKind,
    gas: active.gas,
    gasLoading: active.gasLoading,
    gasError: active.gasError,
  };
};
