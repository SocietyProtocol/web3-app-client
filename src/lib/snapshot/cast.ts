import { getAddress, type Address, type Hex } from "viem";
import { isDuplicateVote } from "@/lib/snapshot/sequencer";
import type { HubProposal, VoteEnvelope } from "@/lib/snapshot/types";
import {
  buildVoteTypedData,
  voteDigest,
  voteEnvelope,
  type SnapshotVoteTypedData,
} from "@/lib/snapshot/vote";

export type CastStep =
  | "switching"
  | "encrypting"
  | "signing"
  | "submitting";

export interface CastDeps {
  /** Current time in milliseconds. */
  now(): number;
  /** Switch the wallet to the app chain before signing. */
  ensureChain(): Promise<void>;
  /** Shutter-encrypt the plaintext choice; returns lowercase 0x hex. */
  encrypt(choice: number, proposalId: Hex): Promise<Hex>;
  /** eth_signTypedData_v4 for the Snapshot Vote typed data by the connected wallet. */
  signVoteTypedData(td: SnapshotVoteTypedData): Promise<Hex>;
  post(envelope: VoteEnvelope): Promise<{ id: string; ipfs?: string }>;
  onStep?(s: CastStep): void;
}

/**
 * Sign a Snapshot vote directly with the connected wallet (E) via
 * eth_signTypedData_v4, then send it to the sequencer.
 *
 * The voting window and the clock are left to the sequencer. A "duplicate
 * message" answer means this exact vote is already stored and is returned as
 * success with the vote digest as id.
 */
export async function castSnapshotVote(
  input: {
    space: string;
    proposal: Pick<HubProposal, "id" | "privacy">;
    choice: number;
    voter: Address;
  },
  deps: CastDeps,
): Promise<{ id: string; ipfs?: string; duplicate: boolean }> {
  const voter = getAddress(input.voter);

  deps.onStep?.("switching");
  await deps.ensureChain();

  let choice: number | Hex = input.choice;
  if (input.proposal.privacy === "shutter") {
    deps.onStep?.("encrypting");
    choice = await deps.encrypt(input.choice, input.proposal.id as Hex);
  }

  const typed = buildVoteTypedData({
    from: voter,
    space: input.space,
    proposal: input.proposal.id,
    choice,
    timestamp: Math.floor(deps.now() / 1000),
  });
  const digest = voteDigest(typed);

  deps.onStep?.("signing");
  const signature = await deps.signVoteTypedData(typed);

  deps.onStep?.("submitting");
  try {
    const receipt = await deps.post(voteEnvelope(voter, signature, typed));
    return { ...receipt, duplicate: false };
  } catch (e) {
    if (isDuplicateVote(e)) return { id: digest, duplicate: true };
    throw e;
  }
}
