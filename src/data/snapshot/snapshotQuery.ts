import { queryOptions } from "@tanstack/react-query";
import type { Address } from "viem";
import {
  fetchSnapshotProposals,
  fetchSnapshotSpace,
  fetchSnapshotVote,
  fetchSnapshotVp,
} from "@/lib/snapshot/hub";
import type { HubProposal, SnapshotSpaceConfig } from "@/lib/snapshot/types";
import {
  snapshotProposalsKey,
  snapshotSpaceKey,
  snapshotVoteKey,
  snapshotVpKey,
} from "./queryKeys";

/** Number of proposals listed per space. */
export const SNAPSHOT_PROPOSALS_LIMIT = 10;

// The hub is rate limited: no refetch on tab focus and a single retry. A
// vote invalidates the vote and proposals keys itself. The proposals list
// is the exception: it is read again when a proposal's start or end time
// passes, since the state of each card (pending, active, closed) comes
// from it.

/** Wait after a start or end time: the hub flips the state at that second. */
export const PROPOSAL_STATE_GRACE_MS = 2_000;
/** Interval while the hub still reports a state the clock has passed. */
export const PROPOSAL_STATE_RETRY_MS = 15_000;
/** How long after a start or end time the hub is retried at most. */
export const PROPOSAL_STATE_RETRY_WINDOW_MS = 5 * 60_000;
/** Longest timer set; the next one is worked out again when it fires. */
const PROPOSAL_STATE_MAX_WAIT_MS = 60 * 60_000;

/** The time (ms) at which the hub will report a new state, or null. */
const nextStateChangeAt = (p: Pick<HubProposal, "state" | "start" | "end">): number | null => {
  if (p.state === "pending") return p.start * 1000;
  if (p.state === "active") return p.end * 1000;
  return null;
};

/**
 * How long until the proposals list should be read again because a pending
 * proposal opens or an active one closes, or false when none will. A time
 * that has already passed (the list is older than it) is retried every
 * PROPOSAL_STATE_RETRY_MS for PROPOSAL_STATE_RETRY_WINDOW_MS.
 */
export function proposalsRefetchMs(
  proposals: Pick<HubProposal, "state" | "start" | "end">[] | undefined,
  nowMs: number,
): number | false {
  let wait: number | false = false;
  for (const p of proposals ?? []) {
    const at = nextStateChangeAt(p);
    if (at === null) continue;
    let ms = at + PROPOSAL_STATE_GRACE_MS - nowMs;
    if (ms <= 0) {
      if (nowMs - at > PROPOSAL_STATE_RETRY_WINDOW_MS) continue;
      ms = PROPOSAL_STATE_RETRY_MS;
    }
    wait = wait === false ? ms : Math.min(wait, ms);
  }
  return wait === false ? false : Math.min(wait, PROPOSAL_STATE_MAX_WAIT_MS);
}

/** Whether a start or end time in the list has passed since it was read. */
export function proposalsOutdated(
  proposals: Pick<HubProposal, "state" | "start" | "end">[] | undefined,
  nowMs: number,
): boolean {
  return (proposals ?? []).some((p) => {
    const at = nextStateChangeAt(p);
    return at !== null && at <= nowMs;
  });
}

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
    // A timer does not fire while the tab is in the background, so a state
    // change missed there is picked up when the tab is back.
    refetchOnWindowFocus: (query) => (proposalsOutdated(query.state.data, Date.now()) ? "always" : false),
    refetchInterval: (query) => proposalsRefetchMs(query.state.data, Date.now()),
    retry: 1,
  });

/**
 * Voting power of `voter` at the proposal's snapshot block. The block is set
 * when the proposal is created, so it is never stale.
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
