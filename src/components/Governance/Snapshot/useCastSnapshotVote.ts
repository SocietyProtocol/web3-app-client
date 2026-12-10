"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useSnackbar } from "notistack";
import { useAccount, usePublicClient, useSignTypedData, useSwitchChain } from "wagmi";
import { isAddressEqual, type Address, type Hex } from "viem";
import { useOutpostAccount } from "@/hooks/useOutpostAccount";
import { expectedNetwork } from "@/lib/wagmi";
import { identityLeft } from "@/lib/outpost-routing";
import { castSnapshotVote, VoteSignatureRejected, type CastStep } from "@/lib/snapshot/cast";
import { isUserRejection, postVote, voteErrorMessage } from "@/lib/snapshot/sequencer";
import type { HubProposal, SnapshotSpaceConfig } from "@/lib/snapshot/types";
import { snapshotProposalsKey, snapshotVoteKey } from "@/data/snapshot/queryKeys";

/** The wallet did not switch to the app chain; nothing was signed. */
class ChainSwitchFailed extends Error {
  constructor(cause: unknown) {
    super(`Switch your wallet to ${expectedNetwork.name} to vote.`, { cause });
    this.name = "ChainSwitchFailed";
  }
}

/** The alert text for a failed vote. */
export function castErrorMessage(e: unknown): string {
  if (e instanceof ChainSwitchFailed || e instanceof VoteSignatureRejected) return e.message;
  return voteErrorMessage(e);
}

export interface SnapshotVoteReceipt {
  /** Sequencer receipt id (the vote digest for a duplicate). */
  id: string;
  /** The 1-based choice that was submitted. */
  choice: number;
  /** When the vote started, in ms. The hub vote made at or after it is this one. */
  since: number;
}

/**
 * Casts a single-choice vote on `proposal` for the connected Society account
 * (the Light Account S), signed by its owner wallet E. See castSnapshotVote
 * for the steps. The receipt is kept so the panel can show the vote before
 * the hub has indexed it.
 */
export function useCastSnapshotVote(cfg: SnapshotSpaceConfig, proposal: HubProposal) {
  const queryClient = useQueryClient();
  const { enqueueSnackbar } = useSnackbar();
  const { address, ownerAddress } = useOutpostAccount();
  const { chainId: walletChainId } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  const { signTypedDataAsync } = useSignTypedData();
  const publicClient = usePublicClient({ chainId: expectedNetwork.id });

  const [step, setStep] = useState<CastStep | "idle">("idle");
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<SnapshotVoteReceipt | null>(null);

  // The identity the panel shows now. A vote started for another identity
  // (the wallet disconnected or switched mid-flight) is dropped on settle.
  const currentAddress = useRef<Address | undefined>(address);
  const mutation = useMutation({
    mutationFn: async (vars: { choice: number; voter: Address; owner: Address; since: number }) => {
      if (!publicClient) throw new Error("No client for the app chain");
      const result = await castSnapshotVote(
        {
          space: cfg.spaceId,
          proposal,
          choice: vars.choice,
          voter: vars.voter,
          owner: vars.owner,
          chainId: expectedNetwork.id,
        },
        {
          now: () => Date.now(),
          ensureChain: async () => {
            if (walletChainId === expectedNetwork.id) return;
            try {
              await switchChainAsync({ chainId: expectedNetwork.id });
            } catch (e) {
              throw new ChainSwitchFailed(e);
            }
          },
          encrypt: async (choice: number, proposalId: Hex) => {
            const shutter = await import("@/lib/snapshot/shutter");
            return shutter.encryptShutterChoice(choice, proposalId, {
              wasmUrl: shutter.SHUTTER_WASM_PATH,
            });
          },
          signOwnerTypedData: (td) => signTypedDataAsync({ account: vars.owner, ...td }),
          verifyHash: (a) => publicClient.verifyHash(a),
          post: (envelope) => postVote(cfg.sequencerUrl, envelope),
          onStep: (s) => {
            if (currentAddress.current === vars.voter) setStep(s);
          },
        },
      );
      return result;
    },
    onSuccess: (result, vars) => {
      if (currentAddress.current !== vars.voter) return;
      setStep("idle");
      setError(null);
      setReceipt({ id: result.id, choice: vars.choice, since: vars.since });
      enqueueSnackbar("Vote submitted", { variant: "success" });
      void queryClient.invalidateQueries({
        queryKey: snapshotVoteKey(cfg.spaceId, proposal.id, vars.voter),
      });
      void queryClient.invalidateQueries({ queryKey: snapshotProposalsKey(cfg.spaceId) });
    },
    onError: (e, vars) => {
      if (currentAddress.current !== vars.voter) return;
      setStep("idle");
      const message = castErrorMessage(e);
      setError(message);
      // A cancelled signature or chain switch is the user's own choice: no toast.
      if (!isUserRejection(e)) enqueueSnackbar(message, { variant: "error" });
    },
  });

  // When the identity changes, the old request can stay open in the wallet
  // indefinitely. Reset detaches the panel from it (its callbacks above still
  // run and ignore the result), so the new identity can vote right away.
  const { mutate, reset, variables } = mutation;
  useEffect(() => {
    const previous = currentAddress.current;
    currentAddress.current = address;
    if (identityLeft(previous, address)) {
      reset();
      setReceipt(null);
      setError(null);
      setStep("idle");
    }
  }, [address, reset]);

  // Pending only for the identity shown now; covers the render before the
  // reset above runs.
  const isPending =
    mutation.isPending && !!address && !!variables && isAddressEqual(variables.voter, address);
  const cast = useCallback(
    (choice: number) => {
      if (!address || !ownerAddress || isPending) return;
      setError(null);
      mutate({ choice, voter: address, owner: ownerAddress, since: Date.now() });
    },
    [address, ownerAddress, isPending, mutate],
  );

  return { cast, step, isPending, error, receipt };
}
