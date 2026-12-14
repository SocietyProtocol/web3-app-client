import type { Address } from "viem";
import type { HubProposal, HubSpace, HubVote, HubVp } from "@/lib/snapshot/types";

/**
 * What the vote panel can offer for one proposal. Everything except
 * "canVote" is read-only and links out to snapshot.org.
 */
export type VoteEligibility =
  | { kind: "loading" }
  | { kind: "disconnected" }
  | { kind: "notActive"; state: string }
  | { kind: "readOnly"; reason: "noSpace" | "otherNetwork" | "unsupportedType" }
  | { kind: "noPower" }
  | { kind: "canVote"; vp: number; existing: HubVote | null };

const SUPPORTED_TYPES = new Set(["basic", "single-choice"]);
// "" and "none" are plain votes; "shutter" encrypts the choice until close.
const SUPPORTED_PRIVACY = new Set(["", "none", "shutter"]);

export function isSupportedVoteKind(p: Pick<HubProposal, "type" | "privacy">): boolean {
  return SUPPORTED_TYPES.has(p.type) && SUPPORTED_PRIVACY.has(p.privacy ?? "");
}

/**
 * Reasons that hold for every viewer, checked before anything about the
 * connected wallet. Snapshot verifies the signature on the space's network,
 * so the space and proposal network must match the app chain.
 */
export function inAppVoteBlocker(i: {
  space: HubSpace | null;
  proposal: HubProposal;
  appChainId: number;
}): null | "noSpace" | "otherNetwork" | "unsupportedType" | "notActive" {
  const { space, proposal, appChainId } = i;
  if (!space) return "noSpace";
  const chain = String(appChainId);
  if (space.network !== chain || proposal.network !== chain) return "otherNetwork";
  if (!isSupportedVoteKind(proposal)) return "unsupportedType";
  if (proposal.state !== "active") return "notActive";
  return null;
}

/**
 * Checks run in a fixed order: blocker, connection, vp loading, vp(E), no power.
 * The voter's recorded vote must be loaded too (null when there is none,
 * undefined while loading): without it the panel would offer a fresh vote to
 * someone who already voted.
 */
export function voteEligibility(i: {
  space: HubSpace | null;
  proposal: HubProposal;
  appChainId: number;
  voter?: Address;
  vp?: HubVp;
  existingVote?: HubVote | null;
}): VoteEligibility {
  const blocker = inAppVoteBlocker(i);
  if (blocker === "notActive") return { kind: "notActive", state: i.proposal.state };
  if (blocker) return { kind: "readOnly", reason: blocker };

  if (!i.voter) return { kind: "disconnected" };
  if (!i.vp) return { kind: "loading" };

  if (i.vp.vp > 0) {
    if (i.existingVote === undefined) return { kind: "loading" };
    return { kind: "canVote", vp: i.vp.vp, existing: i.existingVote };
  }
  return { kind: "noPower" };
}
