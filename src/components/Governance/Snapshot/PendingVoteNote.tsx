"use client";

import { Typography } from "@mui/material";
import { isAddressEqual } from "viem";
import { useOutpostAccount } from "@/hooks/useOutpostAccount";
import { expectedNetwork } from "@/lib/wagmi";
import { lightAccountAddress } from "@/lib/smart-account";
import { voteEligibility } from "@/lib/snapshot/eligibility";
import type { HubProposal, HubSpace, SnapshotSpaceConfig } from "@/lib/snapshot/types";
import { useSnapshotVp } from "@/data/snapshot/useSnapshot";
import { ownerPowerText, shortAddress } from "./voteDisplay";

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
  const { address, ownerAddress, isContractWallet, isLoading } = useOutpostAccount();
  const connected = !!ownerAddress;
  const identityOk =
    connected &&
    !isLoading &&
    !isContractWallet &&
    !!address &&
    isAddressEqual(address, lightAccountAddress(ownerAddress));
  const ownerDiffers = !!address && !!ownerAddress && !isAddressEqual(address, ownerAddress);
  const vpS = useSnapshotVp(cfg, proposal.id, address, identityOk);
  const vpE = useSnapshotVp(cfg, proposal.id, ownerAddress, identityOk && ownerDiffers);

  const eligibility = voteEligibility({
    space,
    // Checked as it will be once voting opens.
    proposal: { ...proposal, state: "active" },
    appChainId: expectedNetwork.id,
    identity: { connected, address, ownerAddress, isContractWallet, isLoading },
    vpS: vpS.data,
    vpE: vpE.data,
    existingVote: null,
    existingVoteE: null,
  });

  let text: string | null = null;
  switch (eligibility.kind) {
    case "disconnected":
      text = "Connect your wallet to vote here once voting starts.";
      break;
    case "contractWallet":
      text = "This wallet votes on Snapshot directly once voting starts.";
      break;
    case "accountMismatch":
      text = "This wallet can't sign for your Society account here.";
      break;
    case "powerOnOldWallet":
      text =
        `Your voting power for this proposal is on your wallet ${shortAddress(eligibility.ownerAddress)}, ` +
        "not on your Society account. Vote on Snapshot with that wallet once voting starts.";
      break;
    case "noPower":
      text = "Your Society account has no voting power on this proposal.";
      break;
    case "canVote":
      text = "You can vote here once voting starts.";
      if (eligibility.owner) text += ` ${ownerPowerText(proposal, eligibility.owner)}`;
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
