"use client";

import { Typography } from "@mui/material";
import { useAccount } from "wagmi";
import { expectedNetwork } from "@/lib/wagmi";
import { voteEligibility } from "@/lib/snapshot/eligibility";
import type { HubProposal, HubSpace, SnapshotSpaceConfig } from "@/lib/snapshot/types";
import { useSnapshotVp } from "@/data/snapshot/useSnapshot";

/**
 * What a pending proposal's card says about voting in the app once it
 * opens. The snapshot block is already set, so the viewer's voting power is
 * known before voting starts. No vote can exist yet, so none is read.
 * The caller renders this only when the space, network and vote type allow
 * an in-app vote.
 */
export const PendingVoteNote = ({
  cfg,
  space,
  proposal,
}: {
  cfg: SnapshotSpaceConfig;
  space: HubSpace;
  proposal: HubProposal;
}) => {
  const { address } = useAccount();
  const vp = useSnapshotVp(cfg, proposal.id, address, !!address);

  const eligibility = voteEligibility({
    space,
    // Checked as it will be once voting opens.
    proposal: { ...proposal, state: "active" },
    appChainId: expectedNetwork.id,
    voter: address,
    vp: vp.data,
    existingVote: null,
  });

  let text: string | null = null;
  switch (eligibility.kind) {
    case "disconnected":
      text = "Connect your wallet to vote here once voting starts.";
      break;
    case "noPower":
      text = "Your wallet has no voting power on this proposal.";
      break;
    case "canVote":
      text = "You can vote here once voting starts.";
      break;
    // loading, and the blockers the caller has already ruled out.
    default:
      text = null;
  }
  if (!text) return null;

  return (
    <Typography
      variant="body2"
      color="text.secondary"
      data-testid="governance-proposal-pending"
      data-state={eligibility.kind}
    >
      {text}
    </Typography>
  );
};
