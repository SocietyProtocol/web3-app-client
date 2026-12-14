"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  useAccount,
  useChainId,
  useSimulateContract,
  useWaitForTransactionReceipt,
  useWriteContract,
} from "wagmi";
import { Hex, TransactionReceipt } from "viem";
import { useSnackbar } from "notistack";
import { useWaitForSubgraphSync } from "@/hooks/useWaitForSubgraphSync";
import { useEstimateGas } from "@/hooks/useEstimateGas";
import { parseErrorMessage, withDecodedRevert } from "@/utils/errors";
import { useExplorerLinkBuilder } from "@/hooks/useExplorerLinkBuilder";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import CloseOutlinedIcon from "@mui/icons-material/CloseOutlined";
import { IconButton, Link, Tooltip } from "@mui/material";
import { QueryKey, useQueryClient } from "@tanstack/react-query";
import { useStableArray } from "./useStableArray";
import {
  sendContractCall,
  walletSupportsSendCalls,
} from "@/lib/account-executor";
import { submitAccountWrite } from "@/lib/account-capabilities";
import {
  WriteRouteKind,
  routeKindAfterRefusal,
  walletPrompt,
} from "@/lib/payment-label";
import { createTransactionNotices } from "@/lib/transaction-notices";

type TransactionStatus = "idle" | "executing" | "success" | "error";

interface UseTransactionParams {
  // Transaction parameters (for upfront configuration)
  address?: Hex;
  abi?: readonly unknown[];
  functionName?: string;
  args?: unknown[];
  value?: bigint;

  // A representative call for writes whose arguments are only known at
  // execute time (e.g. an IPFS URI uploaded on submit). Used only to work
  // out who pays and the fee before the click; never simulated or sent.
  preview?: ExecuteTransactionParams;

  // Simulation options
  simulate?: boolean;

  // Execution options
  enabled?: boolean;
  waitForSync?: boolean;

  queryKeysToInvalidateOnSuccess?: QueryKey[]; // Array of query keys to invalidate on success

  // Callbacks
  onSuccess?: (transactionReceipt: TransactionReceipt) => void;
  onError?: (error: unknown) => void;

  // Messages
  pendingMessage?: string;
  submittedMessage?: string;
  successMessage?: string;
  errorMessage?: string;
  suppressErrorSnackbar?: boolean;
  snackbarKeyPrefix?: string;
}

export interface ExecuteTransactionParams {
  address: Hex;
  abi: readonly unknown[];
  functionName: string;
  args?: unknown[];
  value?: bigint;
}

const TransactionNotificationActions = ({
  txHash,
  id,
}: {
  txHash: Hex;
  id?: string;
}) => {
  const { closeSnackbar } = useSnackbar();

  const buildExplorerLink = useExplorerLinkBuilder();
  const explorerLink = useMemo(
    () => buildExplorerLink({ tx: txHash }),
    [buildExplorerLink, txHash],
  );

  return (
    <>
      <Tooltip title="View on Block Explorer">
        <IconButton
          size="small"
          component={Link}
          href={explorerLink}
          target="_blank"
          rel="noopener noreferrer"
          sx={{
            p: 0.5,
            color: "text.primary",
          }}
        >
          <OpenInNewIcon sx={{ fontSize: 16 }} />
        </IconButton>
      </Tooltip>
      {id && (
        <Tooltip title="Close Notification">
          <IconButton
            size="small"
            sx={{
              p: 0.5,
              color: "text.primary",
            }}
            onClick={() => closeSnackbar(id)}
          >
            <CloseOutlinedIcon sx={{ fontSize: 16 }} />
          </IconButton>
        </Tooltip>
      )}
    </>
  );
};

export const useTransaction = ({
  // Transaction parameters
  address,
  abi,
  functionName,
  args,
  value,
  preview,

  // Options
  simulate = true,
  enabled = true,
  waitForSync = true,

  queryKeysToInvalidateOnSuccess = [],

  // Callbacks
  onSuccess,
  onError,

  // Messages
  pendingMessage,
  submittedMessage = "Transaction submitted",
  successMessage = "Transaction successful!",
  errorMessage = "Transaction failed",
  suppressErrorSnackbar = false,
  snackbarKeyPrefix,
}: UseTransactionParams = {}) => {
  const [status, setStatus] = useState<TransactionStatus>("idle");
  const [txHash, setTxHash] = useState<Hex>();
  const handledTxHashRef = useRef<Hex | undefined>(undefined);
  // The call behind txHash, to name the contract error if it reverts on chain.
  const sentCallRef = useRef<ExecuteTransactionParams | undefined>(undefined);

  const invalidateOnSuccessStable = useStableArray(
    queryKeysToInvalidateOnSuccess,
  );

  const uniqueId = useId();

  const snackbarKeyPrefixFinal = snackbarKeyPrefix ?? `transaction-${uniqueId}`;

  const { enqueueSnackbar, closeSnackbar } = useSnackbar();

  const queryClient = useQueryClient();

  const { writeContractAsync, isPending } = useWriteContract();
  const chainId = useChainId();
  const { address: accountAddress } = useAccount();

  // Who pays is worked out from the configured call, or from the preview
  // when the call is only known at execute time.
  const priced = address
    ? { address, abi, functionName, args, value }
    : (preview ?? {});

  const hasPricedCall = Boolean(
    enabled &&
      simulate &&
      accountAddress &&
      priced.address &&
      priced.abi &&
      priced.functionName &&
      priced.args,
  );
  // Every write is wallet-paid until the WithSig relayer ships.
  const baseRouteKind: WriteRouteKind | undefined = hasPricedCall
    ? "owner"
    : undefined;
  const routeKind = routeKindAfterRefusal(baseRouteKind, false);

  const simulation = useSimulateContract(
    simulate && address && abi && functionName && args && enabled
      ? ({
          address,
          abi,
          functionName,
          args,
          ...(value !== undefined && { value }),

          query: {
            retry: false, // Don't retry simulation on failure
          },
        } as Parameters<typeof useSimulateContract>[0])
      : undefined,
  );

  const txReceipt = useWaitForTransactionReceipt({
    hash: txHash,
  });

  // A write that does not wait for the subgraph does not poll it either.
  const { isSynced, isWaiting, isTimeout } = useWaitForSubgraphSync(
    txReceipt.data?.blockNumber,
    { enabled: waitForSync },
  );

  // Estimate gas for the transaction
  const gasEstimation = useEstimateGas({
    ...priced,
    enabled: hasPricedCall,
  });

  const execute = useCallback(
    async (params?: ExecuteTransactionParams) => {
      const finalAddress = params?.address ?? address;
      const finalAbi = params?.abi ?? abi;
      const finalFunctionName = params?.functionName ?? functionName;
      const finalArgs = params?.args ?? args;
      const finalValue = params?.value ?? value;

      if (!enabled || !finalAddress || !finalAbi || !finalFunctionName) return;
      sentCallRef.current = {
        address: finalAddress,
        abi: finalAbi,
        functionName: finalFunctionName,
        args: finalArgs,
      };

      // Reset previous transaction state when starting a new transaction
      if (status === "success" || status === "error") {
        setTxHash(undefined);
        setStatus("idle");
      }

      const notices = createTransactionNotices(snackbarKeyPrefixFinal, {
        enqueueSnackbar,
        closeSnackbar,
      });

      try {
        setStatus("executing");
        closeSnackbar(`${snackbarKeyPrefixFinal}-error`);
        enqueueSnackbar(pendingMessage ?? walletPrompt("owner"), {
          key: `${snackbarKeyPrefixFinal}-pending`,
          variant: "info",
        });

        const hash = await submitAccountWrite({
          supportsSendCalls: await walletSupportsSendCalls(chainId),
          write: () =>
            writeContractAsync({
              address: finalAddress,
              abi: finalAbi,
              functionName: finalFunctionName,
              args: finalArgs,
              ...(finalValue !== undefined && { value: finalValue }),
            } as Parameters<typeof writeContractAsync>[0]),
          send: async () => {
            closeSnackbar(`${snackbarKeyPrefixFinal}-pending`);
            notices.show("Waiting for the transaction to execute");
            return sendContractCall({
              chainId,
              address: finalAddress,
              abi: finalAbi as readonly unknown[],
              functionName: finalFunctionName,
              args: finalArgs,
              value: finalValue,
            });
          },
        });

        setTxHash(hash);
        closeSnackbar(`${snackbarKeyPrefixFinal}-pending`);
        notices.close();
        enqueueSnackbar(submittedMessage, {
          variant: "info",
          key: `${snackbarKeyPrefixFinal}-submitted`,
          action: (
            <TransactionNotificationActions
              txHash={hash}
              id={`${snackbarKeyPrefixFinal}-submitted`}
            />
          ),
        });
      } catch (error) {
        setStatus("error");
        closeSnackbar(`${snackbarKeyPrefixFinal}-pending`);
        notices.close();

        if (!suppressErrorSnackbar) {
          enqueueSnackbar(parseErrorMessage(error, errorMessage), {
            variant: "error",
            key: `${snackbarKeyPrefixFinal}-error`,
          });
        }
        onError?.(error);
      }
    },
    [
      address,
      abi,
      functionName,
      args,
      value,
      enabled,
      status,
      closeSnackbar,
      snackbarKeyPrefixFinal,
      enqueueSnackbar,
      pendingMessage,
      writeContractAsync,
      chainId,
      submittedMessage,
      suppressErrorSnackbar,
      onError,
      errorMessage,
    ],
  );

  const reset = useCallback(() => {
    setStatus("idle");
    setTxHash(undefined);
  }, []);

  // Handle transaction success/error
  useEffect(() => {
    if (status === "executing" && txReceipt.isFetched) {
      const shouldWait = waitForSync ? isSynced || isTimeout : true;

      if (txReceipt.status === "error") {
        if (handledTxHashRef.current === txHash) return;
        handledTxHashRef.current = txHash;
        const sentCall = sentCallRef.current;
        const error = sentCall
          ? withDecodedRevert(txReceipt.error, sentCall)
          : txReceipt.error;
        queueMicrotask(async () => {
          setStatus("error");
          if (!suppressErrorSnackbar) {
            enqueueSnackbar(parseErrorMessage(error, errorMessage), {
              variant: "error",
              key: `${snackbarKeyPrefixFinal}-error`,
            });
          }
          onError?.(error);
        });
      } else if (txReceipt.status === "success" && shouldWait) {
        if (handledTxHashRef.current === txHash) return;
        handledTxHashRef.current = txHash;
        queueMicrotask(async () => {
          try {
            await Promise.all(
              invalidateOnSuccessStable.map((queryKey) =>
                queryClient.invalidateQueries({ queryKey }),
              ),
            );
          } catch (error) {
            console.error("Error invalidating queries:", error);
          }

          setStatus("success");
          enqueueSnackbar(successMessage, {
            key: `${snackbarKeyPrefixFinal}-success`,
            variant: "success",
            action: txHash ? (
              <TransactionNotificationActions
                txHash={txHash}
                id={`${snackbarKeyPrefixFinal}-success`}
              />
            ) : undefined,
          });

          onSuccess?.(txReceipt.data);
        });
      }
    }
  }, [
    status,
    txReceipt.isFetched,
    txReceipt.status,
    txReceipt.error,
    txReceipt.data,
    isSynced,
    isTimeout,
    waitForSync,
    enqueueSnackbar,
    successMessage,
    txHash,
    suppressErrorSnackbar,
    snackbarKeyPrefixFinal,
    errorMessage,
    queryClient,
    onError,
    invalidateOnSuccessStable,
    onSuccess,
  ]);

  useEffect(() => {
    if (simulation.isError) {
      console.error("Transaction simulation error:", simulation.error);
    }
  }, [simulation.isError, simulation.error]);

  return {
    execute,
    reset,
    status,
    isLoading:
      status === "executing" || isPending || (waitForSync && isWaiting),
    isSigning: status === "executing" && !txHash,
    isConfirming: status === "executing" && txHash && txReceipt.isLoading,
    isExecuting: status === "executing",
    isSuccess: status === "success",
    isError: status === "error",
    isSyncing: status === "executing" && waitForSync && isWaiting,

    // Simulation state
    simulation: {
      isError: simulation.isError,
      error: simulation.error,
      isFetching: simulation.isFetching,
      isLoading: simulation.isLoading,
      isSuccess: simulation.isSuccess,
    },

    // Who acts and pays: the connected wallet until sponsored writes ship.
    sender: accountAddress,
    routeKind,

    // Gas estimation
    gas: gasEstimation.totalUsd,
    gasLoading: hasPricedCall && gasEstimation.isLoading,
    gasError: hasPricedCall && gasEstimation.isError,
    txReceipt,
    txHash,
  };
};
