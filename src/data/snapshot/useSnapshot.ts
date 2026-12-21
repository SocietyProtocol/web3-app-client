"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import type { SnapshotSpaceConfig } from "@/lib/snapshot/types";
import { pollMs } from "@/lib/e2e-timing";
import {
  snapshotProposalsQueryOptions,
  snapshotSpaceQueryOptions,
  snapshotVoteQueryOptions,
  snapshotVpQueryOptions,
} from "./snapshotQuery";

/** How often, and how long, the vote is read again after a submission. */
export const VOTE_POLL_MS = 3_000;
export const VOTE_POLL_WINDOW_MS = 30_000;

export const useSnapshotSpace = (cfg?: SnapshotSpaceConfig) =>
  useQuery(snapshotSpaceQueryOptions(cfg));

export const useSnapshotProposals = (cfg?: SnapshotSpaceConfig) =>
  useQuery(snapshotProposalsQueryOptions(cfg));

export const useSnapshotVp = (
  cfg: SnapshotSpaceConfig | undefined,
  proposalId: string,
  voter: Address | undefined,
  enabled: boolean,
) => useQuery(snapshotVpQueryOptions(cfg, proposalId, voter, enabled));

/**
 * The voter's recorded vote. With `pollSince` (ms, the start of a vote this
 * page submitted), the vote is read again every few seconds, for up to 30
 * seconds, until the hub returns a vote made at or after that time: the hub
 * indexes a vote a moment after the sequencer accepts it.
 */
export const useSnapshotVote = (
  cfg: SnapshotSpaceConfig | undefined,
  proposalId: string,
  voter: Address | undefined,
  options?: { pollSince?: number },
) => {
  const pollSince = options?.pollSince;
  return useQuery({
    ...snapshotVoteQueryOptions(cfg, proposalId, voter),
    refetchInterval: (query) => {
      if (pollSince === undefined) return false;
      if (Date.now() - pollSince > VOTE_POLL_WINDOW_MS) return false;
      const vote = query.state.data;
      if (vote && vote.created >= Math.floor(pollSince / 1000)) return false;
      return pollMs(VOTE_POLL_MS);
    },
  });
};
