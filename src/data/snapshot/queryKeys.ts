import type { Address } from "viem";

// Hub reads are keyed by space id; voter addresses are lowercased so that a
// checksummed and a lowercase address share one cache entry.

export const snapshotSpaceKey = (spaceId: string) =>
  ["snapshot", "space", spaceId] as const;

export const snapshotProposalsKey = (spaceId: string) =>
  ["snapshot", "proposals", spaceId] as const;

export const snapshotVpKey = (spaceId: string, proposalId: string, voter?: Address) =>
  ["snapshot", "vp", spaceId, proposalId, voter?.toLowerCase()] as const;

export const snapshotVoteKey = (spaceId: string, proposalId: string, voter?: Address) =>
  ["snapshot", "vote", spaceId, proposalId, voter?.toLowerCase()] as const;
