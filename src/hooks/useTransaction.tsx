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
  useSignTypedData,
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
  waitForGasDripConfirmation,
  walletSupportsSendCalls,
} from "@/lib/account-executor";
import { submitAccountWrite } from "@/lib/account-capabilities";
import {
  WriteRouteKind,
  routeKindAfterRefusal,
  walletPrompt,
} from "@/lib/payment-label";
import { createTransactionNotices } from "@/lib/transaction-notices";
import {
  buildGasDripTypedDataForRequest,
  computeRelayDeadline,
  dryRunRelay,
  isClientSponsorshipEnabled,
  submitGasDrip,
  toRelayDryRunRequest,
} from "@/lib/relay-client";
import { type RelayInvitePayload } from "@/lib/relay-typed-data";
import { sponsorshipIsUnavailable } from "@/lib/sponsorship-errors";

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

  // Optional invite payload for invite-gated sponsored createProfile.
  relayInvite?: RelayInvitePayload;

  // Optional human-readable action label shown before asking for a free signature.
  previewLabel?: string;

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
  relayInvite?: RelayInvitePayload;
  previewLabel?: string;
}

const DRY_RUN_DEBOUNCE_MS = 100;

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
  relayInvite,
  previewLabel,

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
  const [sponsorshipRefused, setSponsorshipRefused] = useState(false);
  const [dryRunResult, setDryRunResult] = useState<{
    key: string;
    status: "sponsored" | "unavailable";
  } | null>(null);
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
  const { signTypedDataAsync, isPending: isTypedDataPending } =
    useSignTypedData();
  const chainId = useChainId();
  const { address: accountAddress } = useAccount();

  // Who pays is worked out from the configured call, or from the preview
  // when the call is only known at execute time.
  const priced = address
    ? { address, abi, functionName, args, value, relayInvite }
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

  const sponsorshipEnabled = isClientSponsorshipEnabled();

  const pricedRelayRequest = useMemo(() => {
    if (
      !sponsorshipEnabled ||
      !hasPricedCall ||
      !accountAddress ||
      !priced.address ||
      !priced.abi ||
      !priced.functionName
    ) {
      return null;
    }
    return toRelayDryRunRequest({
      chainId,
      address: priced.address,
      abi: priced.abi,
      functionName: priced.functionName,
      args: priced.args,
      value: priced.value,
      user: accountAddress,
      invite: priced.relayInvite ?? relayInvite,
    });
  }, [
    sponsorshipEnabled,
    hasPricedCall,
    accountAddress,
    chainId,
    priced.address,
    priced.abi,
    priced.functionName,
    priced.args,
    priced.value,
    priced.relayInvite,
    relayInvite,
  ]);

  const dryRunKey = useMemo(
    () => (pricedRelayRequest ? JSON.stringify(pricedRelayRequest) : ""),
    [pricedRelayRequest],
  );

  // Check `/api/relay?dryRun=1` before showing "Free - Society covers gas".
  useEffect(() => {
    if (!dryRunKey || !pricedRelayRequest) return;
    if (dryRunResult?.key === dryRunKey) return;

    const controller = new AbortController();
    const timer = setTimeout(() => {
      void dryRunRelay(pricedRelayRequest, controller.signal)
        .then(() => {
          if (!controller.signal.aborted) {
            setSponsorshipRefused(false);
            setDryRunResult({ key: dryRunKey, status: "sponsored" });
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setDryRunResult({ key: dryRunKey, status: "unavailable" });
          }
        });
    }, DRY_RUN_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [dryRunKey, pricedRelayRequest, dryRunResult?.key]);

  const dryRunLoading = Boolean(
    dryRunKey && dryRunResult?.key !== dryRunKey,
  );

  const baseRouteKind: WriteRouteKind | undefined = !hasPricedCall
    ? undefined
    : dryRunKey
      ? dryRunResult?.key === dryRunKey
        ? dryRunResult.status === "sponsored"
          ? "sponsored"
          : "owner"
        : undefined
      : "owner";

  const routeKind = routeKindAfterRefusal(baseRouteKind, sponsorshipRefused);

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

  // Estimate gas when the wallet will pay (skipped while confirmed sponsored).
  const gasEstimation = useEstimateGas({
    ...priced,
    enabled: hasPricedCall && routeKind === "owner",
  });

  const execute = useCallback(
    async (params?: ExecuteTransactionParams) => {
      const finalAddress = params?.address ?? address;
      const finalAbi = params?.abi ?? abi;
      const finalFunctionName = params?.functionName ?? functionName;
      const finalArgs = params?.args ?? args;
      const finalValue = params?.value ?? value;
      const finalInvite = params?.relayInvite ?? relayInvite;
      const finalPreviewLabel = params?.previewLabel ?? previewLabel;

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

        let hash: Hex | undefined;
        let gasFunded = false;
        const relayRequest =
          sponsorshipEnabled && accountAddress
            ? toRelayDryRunRequest({
                chainId,
                address: finalAddress,
                abi: finalAbi,
                functionName: finalFunctionName,
                args: finalArgs,
                value: finalValue,
                user: accountAddress,
                invite: finalInvite,
              })
            : null;

        if (relayRequest && !sponsorshipRefused) {
          let signatureRequested = false;
          try {
            // Re-check eligibility and fetch fresh drip quote + one-time nonce right before signing.
            const dryRun = await dryRunRelay(relayRequest);
            const deadline = computeRelayDeadline(dryRun.deadlineMaxSeconds);
            const typedData = buildGasDripTypedDataForRequest({
              chainId: dryRun.chainId,
              verifyingContract: finalAddress,
              request: relayRequest,
              maxDripWei: dryRun.maxDripWei,
              nonce: dryRun.nonce,
              deadline,
            });

            const signPrompt =
              pendingMessage ??
              (finalPreviewLabel
                ? `${finalPreviewLabel} — ${walletPrompt("sponsored")}`
                : walletPrompt("sponsored"));

            enqueueSnackbar(signPrompt, {
              key: `${snackbarKeyPrefixFinal}-pending`,
              variant: "info",
            });

            signatureRequested = true;
            const signature = await signTypedDataAsync(
              typedData as Parameters<typeof signTypedDataAsync>[0],
            );

            closeSnackbar(`${snackbarKeyPrefixFinal}-pending`);
            notices.show("Sending gas to your wallet...");

            const drip = await submitGasDrip({
              ...relayRequest,
              maxDripWei: dryRun.maxDripWei.toString(),
              nonce: dryRun.nonce.toString(),
              deadline: deadline.toString(),
              signature,
            });

            // Wait for the gas drip to mine before prompting the wallet so the
            // user's wallet immediately sees the funded ETH balance.
            await waitForGasDripConfirmation(drip.hash, dryRun.chainId, {
              recipient: accountAddress,
              expectedMinBalanceWei: dryRun.requiredWei,
            });
            notices.close();
            gasFunded = true;
          } catch (sponsorError) {
            closeSnackbar(`${snackbarKeyPrefixFinal}-pending`);
            notices.close();
            // CRITICAL INVARIANT: never auto-pay after signTypedDataAsync was requested.
            if (
              !sponsorshipIsUnavailable(sponsorError, { signatureRequested })
            ) {
              throw sponsorError;
            }
            setSponsorshipRefused(true);
          }
        }

        if (!hash) {
          const confirmPrompt = gasFunded
            ? "Gas received! Please confirm the transaction in your wallet"
            : (pendingMessage ?? walletPrompt("owner"));

          enqueueSnackbar(confirmPrompt, {
            key: `${snackbarKeyPrefixFinal}-pending`,
            variant: "info",
          });

          hash = await submitAccountWrite({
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
        }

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
      relayInvite,
      previewLabel,
      enabled,
      status,
      closeSnackbar,
      snackbarKeyPrefixFinal,
      enqueueSnackbar,
      pendingMessage,
      sponsorshipEnabled,
      sponsorshipRefused,
      accountAddress,
      signTypedDataAsync,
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
    setSponsorshipRefused(false);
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
      status === "executing" ||
      isPending ||
      isTypedDataPending ||
      (waitForSync && isWaiting),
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

    // Who acts and pays: sponsored when dry-run approves, wallet otherwise.
    sender: accountAddress,
    routeKind,

    // Gas estimation
    gas: routeKind === "owner" ? gasEstimation.totalUsd : undefined,
    gasLoading:
      hasPricedCall &&
      (dryRunLoading || (routeKind === "owner" && gasEstimation.isLoading)),
    gasError:
      hasPricedCall && routeKind === "owner" && gasEstimation.isError,
    txReceipt,
    txHash,
  };
};
