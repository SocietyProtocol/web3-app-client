import { getAddress, type Address, type Hex } from "viem";
import {
  lightAccountInnerSignature,
  lightAccountTypedData,
  wrapLightAccountSignature6492,
  type LightAccountTypedData,
} from "@/lib/light-account-signature";
import { lightAccountAddress } from "@/lib/smart-account";
import { isDuplicateVote } from "@/lib/snapshot/sequencer";
import type { HubProposal, VoteEnvelope } from "@/lib/snapshot/types";
import {
  buildVoteTypedData,
  voteDigest,
  voteEnvelope,
} from "@/lib/snapshot/vote";

/**
 * The owner wallet cannot produce a signature the Society account accepts:
 * the voter is not the owner's Light Account at salt 0, or verifyHash on the
 * app chain returned false (owner rotated, wrong chain, bad signature).
 */
export class VoteSignatureRejected extends Error {
  constructor(message = "This wallet can't sign for your Society account.") {
    super(message);
    this.name = "VoteSignatureRejected";
  }
}

export type CastStep =
  | "switching"
  | "encrypting"
  | "signing"
  | "verifying"
  | "submitting";

export interface CastDeps {
  /** Current time in milliseconds. */
  now(): number;
  /** Switch the wallet to the app chain (the Light Account domain chainId). */
  ensureChain(): Promise<void>;
  /** Shutter-encrypt the plaintext choice; returns lowercase 0x hex. */
  encrypt(choice: number, proposalId: Hex): Promise<Hex>;
  /** eth_signTypedData_v4 by the owner wallet. */
  signOwnerTypedData(td: LightAccountTypedData): Promise<Hex>;
  /** publicClient.verifyHash on the app chain (handles EIP-6492 and 1271). */
  verifyHash(a: { address: Address; hash: Hex; signature: Hex }): Promise<boolean>;
  post(envelope: VoteEnvelope): Promise<{ id: string; ipfs?: string }>;
  onStep?(s: CastStep): void;
}

/**
 * Sign a Snapshot vote for the Society account S (voter) with its owner E,
 * check it on chain, then send it to the sequencer.
 *
 * The signature is always EIP-6492 wrapped, so it verifies whether S is
 * deployed or not. The voting window and the clock are left to the sequencer.
 * A "duplicate message" answer means this exact vote is already stored and is
 * returned as success with the vote digest as id.
 */
export async function castSnapshotVote(
  input: {
    space: string;
    proposal: Pick<HubProposal, "id" | "privacy">;
    choice: number;
    voter: Address;
    owner: Address;
    chainId: number;
  },
  deps: CastDeps,
): Promise<{ id: string; ipfs?: string; duplicate: boolean }> {
  const voter = getAddress(input.voter);
  if (voter !== lightAccountAddress(input.owner)) {
    throw new VoteSignatureRejected();
  }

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
  const ownerSig = await deps.signOwnerTypedData(
    lightAccountTypedData(voter, input.chainId, digest),
  );
  const signature = wrapLightAccountSignature6492(
    input.owner,
    lightAccountInnerSignature(ownerSig),
  );

  deps.onStep?.("verifying");
  const valid = await deps.verifyHash({ address: voter, hash: digest, signature });
  if (!valid) throw new VoteSignatureRejected();

  deps.onStep?.("submitting");
  try {
    const receipt = await deps.post(voteEnvelope(voter, signature, typed));
    return { ...receipt, duplicate: false };
  } catch (e) {
    if (isDuplicateVote(e)) return { id: digest, duplicate: true };
    throw e;
  }
}
