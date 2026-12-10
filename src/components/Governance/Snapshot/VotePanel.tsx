"use client";

import { Alert, Box, Button, Skeleton, Stack, Typography } from "@mui/material";
import { isAddressEqual } from "viem";
import { useOutpostAccount } from "@/hooks/useOutpostAccount";
import { expectedNetwork } from "@/lib/wagmi";
import { lightAccountAddress } from "@/lib/smart-account";
import { snapshotProposalUrl } from "@/lib/snapshot/config";
import { inAppVoteBlocker, voteEligibility } from "@/lib/snapshot/eligibility";
import type { HubProposal, SnapshotSpaceConfig } from "@/lib/snapshot/types";
import { useSnapshotSpace, useSnapshotVote, useSnapshotVp } from "@/data/snapshot/useSnapshot";
import { useCastSnapshotVote } from "./useCastSnapshotVote";
import { ownerPowerText, pendingButtonText, shortAddress, stepText, votedText } from "./voteDisplay";

const READ_ONLY_TEXT = {
  noSpace: "This proposal can't be voted on in the app.",
  otherNetwork: "This space votes on another network, so voting happens on Snapshot.",
  unsupportedType: "This voting type isn't supported in the app.",
} as const;

const SnapshotLink = ({ href, variant = "outlined" }: { href: string; variant?: "outlined" | "text" }) => (
  <Button
    variant={variant}
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    data-testid="governance-vote-snapshot-link"
    sx={{ alignSelf: "flex-start", width: { xs: "100%", sm: "auto" } }}
  >
    Vote on Snapshot →
  </Button>
);

/**
 * In-app vote for one active proposal. The Society account S votes; its
 * owner wallet E signs. Anything the app can't vote on links to Snapshot.
 */
export const VotePanel = ({ cfg, proposal }: { cfg: SnapshotSpaceConfig; proposal: HubProposal }) => {
  const identity = useOutpostAccount();
  const { address, ownerAddress, isContractWallet, isLoading } = identity;
  const connected = !!ownerAddress;
  const space = useSnapshotSpace(cfg);
  const cast = useCastSnapshotVote(cfg, proposal);

  const blocker = space.data === undefined ? "loading" : inAppVoteBlocker({
    space: space.data,
    proposal,
    appChainId: expectedNetwork.id,
  });
  // Voting power is read only when nothing else rules the vote out, to keep
  // hub queries down (the hub is rate limited).
  const identityOk =
    blocker === null &&
    connected &&
    !isLoading &&
    !isContractWallet &&
    !!address &&
    isAddressEqual(address, lightAccountAddress(ownerAddress));
  const vpS = useSnapshotVp(cfg, proposal.id, address, identityOk);
  const ownerDiffers = !!address && !!ownerAddress && !isAddressEqual(address, ownerAddress);
  // vp(E) is read even when S has power: the owner wallet's power at the
  // proposal snapshot counts separately and only E can cast it.
  const vpE = useSnapshotVp(cfg, proposal.id, ownerAddress, identityOk && ownerDiffers);
  const vote = useSnapshotVote(cfg, proposal.id, identityOk ? address : undefined, {
    pollSince: cast.receipt?.since,
  });
  // E's own vote, read only when E has power: it votes on snapshot.org.
  const powerOnE = identityOk && ownerDiffers && (vpE.data?.vp ?? 0) > 0;
  const voteE = useSnapshotVote(cfg, proposal.id, powerOnE ? ownerAddress : undefined);

  const snapshotUrl = snapshotProposalUrl(cfg, proposal.id);
  const eligibility =
    space.data === undefined
      ? ({ kind: "loading" } as const)
      : voteEligibility({
          space: space.data,
          proposal,
          appChainId: expectedNetwork.id,
          identity: { connected, address, ownerAddress, isContractWallet, isLoading },
          vpS: vpS.data,
          vpE: vpE.data,
          existingVote: vote.data,
          existingVoteE: voteE.data,
        });
  const vpFailed = vpS.isError || vpE.isError;
  const voteFailed = (vote.isError && vote.data === undefined) || (voteE.isError && voteE.data === undefined);
  const state = (vpFailed || voteFailed) && eligibility.kind === "loading" ? "error" : eligibility.kind;

  let body: React.ReactNode;
  if (state === "error") {
    body = (
      <>
        <Typography variant="body2">
          {vpFailed ? "Couldn't load your voting power." : "Couldn't load your vote."}
        </Typography>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
          <Button
            variant="contained"
            onClick={() => {
              if (vpS.isError) void vpS.refetch();
              if (vpE.isError) void vpE.refetch();
              if (vote.isError) void vote.refetch();
              if (voteE.isError) void voteE.refetch();
            }}
          >
            Retry
          </Button>
          <SnapshotLink href={snapshotUrl} />
        </Stack>
      </>
    );
  } else {
    switch (eligibility.kind) {
      case "loading":
        body = <Skeleton variant="rounded" height={40} data-testid="governance-vote-loading" />;
        break;
      case "disconnected":
        body = <Typography variant="body2">Connect your wallet to vote.</Typography>;
        break;
      case "notActive":
        body = <SnapshotLink href={snapshotUrl} />;
        break;
      case "readOnly":
        body = (
          <>
            <Typography variant="body2">{READ_ONLY_TEXT[eligibility.reason]}</Typography>
            <SnapshotLink href={snapshotUrl} />
          </>
        );
        break;
      case "contractWallet":
        body = (
          <>
            <Typography variant="body2">This wallet votes on Snapshot directly.</Typography>
            <SnapshotLink href={snapshotUrl} />
          </>
        );
        break;
      case "accountMismatch":
        body = (
          <>
            <Typography variant="body2">
              This wallet can&apos;t sign for your Society account here.
            </Typography>
            <SnapshotLink href={snapshotUrl} />
          </>
        );
        break;
      case "powerOnOldWallet": {
        const voted = votedText(proposal, eligibility.existing, null);
        body = (
          <>
            {voted && (
              <Typography variant="body2" sx={{ fontWeight: 700 }} data-testid="governance-vote-voted">
                {voted}
              </Typography>
            )}
            <Typography variant="body2">
              Your voting power for this proposal is on your wallet{" "}
              {shortAddress(eligibility.ownerAddress)}, not on your Society account.{" "}
              {voted
                ? "Vote on Snapshot with that wallet to change your vote until the proposal closes."
                : "Vote on Snapshot with that wallet."}
            </Typography>
            <SnapshotLink href={snapshotUrl} />
          </>
        );
        break;
      }
      case "noPower":
        body = (
          <>
            <Typography variant="body2">
              Your Society account has no voting power on this proposal.
            </Typography>
            <SnapshotLink href={snapshotUrl} />
          </>
        );
        break;
      case "canVote": {
        const voted = votedText(proposal, eligibility.existing, cast.receipt);
        const status = cast.isPending ? stepText(cast.step) : "";
        body = (
          <>
            {voted && (
              <Typography variant="body2" sx={{ fontWeight: 700 }} data-testid="governance-vote-voted">
                {voted}
              </Typography>
            )}
            {voted && (
              <Typography variant="body2" color="text.secondary">
                Choose again to change your vote until the proposal closes.
              </Typography>
            )}
            <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
              {proposal.choices.map((label, i) => (
                <Button
                  key={`${i}-${label}`}
                  variant="contained"
                  disabled={cast.isPending}
                  onClick={() => cast.cast(i + 1)}
                  // The name stays the choice while the text shows progress.
                  aria-label={label}
                  data-testid="governance-vote-choice"
                  data-choice={i + 1}
                  sx={{ width: { xs: "100%", sm: "auto" } }}
                >
                  {cast.isPending ? pendingButtonText(cast.step) : label}
                </Button>
              ))}
            </Stack>
            <Typography
              role="status"
              aria-live="polite"
              variant="body2"
              data-testid="governance-vote-status"
            >
              {status}
            </Typography>
            {cast.error && (
              <Alert severity="error" data-testid="governance-vote-error">
                {cast.error}
              </Alert>
            )}
            {eligibility.owner && (
              <Typography variant="body2" data-testid="governance-vote-owner-power">
                {ownerPowerText(proposal, eligibility.owner)}
              </Typography>
            )}
            <Typography variant="caption" color="text.secondary">
              Your wallet will ask you to sign a LightAccountMessage. It approves this vote for
              your Society account {shortAddress(address ?? "")}. No transaction, no gas.
            </Typography>
            <SnapshotLink href={snapshotUrl} variant="text" />
          </>
        );
        break;
      }
    }
  }

  return (
    <Box data-testid="governance-vote-panel" data-state={state}>
      <Stack spacing={1.5}>{body}</Stack>
    </Box>
  );
};
