import { type Address, getAddress, isAddressEqual } from "viem";
import { lightAccountAddress } from "@/lib/smart-account";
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
  | { kind: "contractWallet" }
  // The connected Society account S is not lightAccountAddress(owner E).
  | { kind: "accountMismatch" }
  // vp(S) is 0 but vp(E) > 0: the proposal snapshot was taken before S held
  // the badge, so only the old wallet can vote (on snapshot.org).
  | { kind: "powerOnOldWallet"; ownerAddress: Address; vp: number }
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
 * and the Light Account domain uses the app chain, so both must match.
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
 * Checks run in a fixed order: blocker, connection, identity loading,
 * contract wallet, account mismatch, vp loading, vp(S), vp(E), no power.
 * vpE is only needed when vp(S) is 0.
 */
export function voteEligibility(i: {
  space: HubSpace | null;
  proposal: HubProposal;
  appChainId: number;
  identity: {
    connected: boolean;
    address?: Address;
    ownerAddress?: Address;
    isContractWallet: boolean;
    isLoading: boolean;
  };
  vpS?: HubVp;
  vpE?: HubVp;
  existingVote?: HubVote | null;
}): VoteEligibility {
  const blocker = inAppVoteBlocker(i);
  if (blocker === "notActive") return { kind: "notActive", state: i.proposal.state };
  if (blocker) return { kind: "readOnly", reason: blocker };

  const { identity } = i;
  if (!identity.connected) return { kind: "disconnected" };
  const { address, ownerAddress } = identity;
  if (identity.isLoading || !address || !ownerAddress) return { kind: "loading" };
  if (identity.isContractWallet) return { kind: "contractWallet" };
  if (!isAddressEqual(address, lightAccountAddress(ownerAddress))) {
    return { kind: "accountMismatch" };
  }

  if (!i.vpS) return { kind: "loading" };
  if (i.vpS.vp > 0) {
    return { kind: "canVote", vp: i.vpS.vp, existing: i.existingVote ?? null };
  }

  if (!isAddressEqual(ownerAddress, address)) {
    if (!i.vpE) return { kind: "loading" };
    if (i.vpE.vp > 0) {
      return { kind: "powerOnOldWallet", ownerAddress: getAddress(ownerAddress), vp: i.vpE.vp };
    }
  }
  return { kind: "noPower" };
}
