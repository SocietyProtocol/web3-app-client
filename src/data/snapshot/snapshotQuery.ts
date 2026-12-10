import { queryOptions } from "@tanstack/react-query";
import type { Address } from "viem";
import {
  fetchSnapshotProposals,
  fetchSnapshotSpace,
  fetchSnapshotVote,
  fetchSnapshotVp,
} from "@/lib/snapshot/hub";
import type { SnapshotSpaceConfig } from "@/lib/snapshot/types";
import {
  snapshotProposalsKey,
  snapshotSpaceKey,
  snapshotVoteKey,
  snapshotVpKey,
} from "./queryKeys";

/** Number of proposals listed per space. */
export const SNAPSHOT_PROPOSALS_LIMIT = 10;

// The hub is rate limited: no refetch on tab focus and a single retry. A
// vote invalidates the vote and proposals keys itself.

/** The space (network, voting settings). null when the hub has no such space. */
export const snapshotSpaceQueryOptions = (cfg?: SnapshotSpaceConfig) =>
  queryOptions({
    queryKey: snapshotSpaceKey(cfg?.spaceId ?? ""),
    queryFn: () => {
      if (!cfg) throw new Error("Snapshot space is not configured");
      return fetchSnapshotSpace(cfg);
    },
    enabled: !!cfg,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
  });

/** The latest proposals of the space, newest first. */
export const snapshotProposalsQueryOptions = (cfg?: SnapshotSpaceConfig) =>
  queryOptions({
    queryKey: snapshotProposalsKey(cfg?.spaceId ?? ""),
    queryFn: () => {
      if (!cfg) throw new Error("Snapshot space is not configured");
      return fetchSnapshotProposals(cfg, SNAPSHOT_PROPOSALS_LIMIT);
    },
    enabled: !!cfg,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
  });

/**
 * Voting power of `voter` at the proposal's snapshot block. It cannot change
 * once the proposal has started, so it is never stale.
 */
export const snapshotVpQueryOptions = (
  cfg: SnapshotSpaceConfig | undefined,
  proposalId: string,
  voter: Address | undefined,
  enabled: boolean,
) =>
  queryOptions({
    queryKey: snapshotVpKey(cfg?.spaceId ?? "", proposalId, voter),
    queryFn: () => {
      if (!cfg || !voter) throw new Error("Snapshot voter is not set");
      return fetchSnapshotVp(cfg, voter, proposalId);
    },
    enabled: enabled && !!cfg && !!voter,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: 1,
  });

/** The vote `voter` has recorded on the proposal, or null. */
export const snapshotVoteQueryOptions = (
  cfg: SnapshotSpaceConfig | undefined,
  proposalId: string,
  voter: Address | undefined,
) =>
  queryOptions({
    queryKey: snapshotVoteKey(cfg?.spaceId ?? "", proposalId, voter),
    queryFn: () => {
      if (!cfg || !voter) throw new Error("Snapshot voter is not set");
      return fetchSnapshotVote(cfg, voter, proposalId);
    },
    enabled: !!cfg && !!voter,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    retry: 1,
  });
