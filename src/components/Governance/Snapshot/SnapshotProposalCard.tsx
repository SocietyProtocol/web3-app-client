"use client";

import { Box, Button, Chip, LinearProgress, Paper, Stack, Typography } from "@mui/material";
import { formatDateTime } from "@/utils/date";
import { expectedNetwork } from "@/lib/wagmi";
import { snapshotProposalUrl } from "@/lib/snapshot/config";
import { inAppVoteBlocker } from "@/lib/snapshot/eligibility";
import { useSnapshotSpace } from "@/data/snapshot/useSnapshot";
import type { HubProposal, SnapshotSpaceConfig } from "@/lib/snapshot/types";
import { resultRows, stateLabel } from "./voteDisplay";
import { PendingVoteNote } from "./PendingVoteNote";
import { VotePanel } from "./VotePanel";

const STATE_COLOR: Record<string, "success" | "default" | "info"> = {
  active: "success",
  pending: "info",
  closed: "default",
};

const formatScore = (score: number) =>
  score.toLocaleString(undefined, { maximumFractionDigits: 2 });

export const SnapshotProposalCard = ({
  cfg,
  proposal,
}: {
  cfg: SnapshotSpaceConfig;
  proposal: HubProposal;
}) => {
  const rows = resultRows(proposal);
  const encrypted = proposal.privacy === "shutter" && proposal.scores_state !== "final";
  const endLabel = proposal.state === "closed" ? "Ended" : "Ends";
  const pending = proposal.state === "pending";
  // Whether the space, network and vote type allow an in-app vote once the
  // proposal opens. PendingVoteNote then checks the viewer.
  const space = useSnapshotSpace(cfg);
  const votableLater =
    pending &&
    space.data !== undefined &&
    inAppVoteBlocker({
      space: space.data,
      proposal: { ...proposal, state: "active" },
      appChainId: expectedNetwork.id,
    }) === null;

  return (
    <Paper
      variant="outlined"
      data-testid="governance-proposal"
      data-proposal-id={proposal.id}
      sx={{ p: { xs: 2, sm: 3 }, borderRadius: 2, backgroundColor: "background.default" }}
    >
      <Stack spacing={2}>
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={1}
          sx={{ justifyContent: "space-between", alignItems: { xs: "flex-start", sm: "center" } }}
        >
          <Typography variant="h6" component="h3" sx={{ fontWeight: 700, overflowWrap: "anywhere" }}>
            {proposal.title}
          </Typography>
          <Chip
            size="small"
            label={stateLabel(proposal.state)}
            color={STATE_COLOR[proposal.state] ?? "default"}
            data-testid="governance-proposal-state"
          />
        </Stack>
        <Typography variant="body2" color="text.secondary" data-testid="governance-proposal-dates">
          {pending && <>Voting starts {formatDateTime(proposal.start)} · </>}
          {endLabel} {formatDateTime(proposal.end)} · {proposal.votes}{" "}
          {proposal.votes === 1 ? "vote" : "votes"}
        </Typography>
        {votableLater && space.data && (
          <PendingVoteNote cfg={cfg} space={space.data} proposal={proposal} />
        )}

        {rows && (
          <Stack spacing={1} data-testid="governance-proposal-results">
            {rows.map((row, i) => (
              <Box key={`${i}-${row.label}`}>
                <Stack direction="row" sx={{ justifyContent: "space-between", gap: 1 }}>
                  <Typography variant="body2" id={`${proposal.id}-choice-${i}`}>
                    {row.label}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {row.percent.toFixed(1)}% · {formatScore(row.score)}
                  </Typography>
                </Stack>
                <LinearProgress
                  variant="determinate"
                  value={row.percent}
                  aria-labelledby={`${proposal.id}-choice-${i}`}
                  sx={{ height: 6, borderRadius: 3 }}
                />
              </Box>
            ))}
          </Stack>
        )}
        {encrypted && (
          <Typography variant="body2" color="text.secondary" data-testid="governance-proposal-encrypted">
            Votes are encrypted until the proposal closes.
          </Typography>
        )}

        {proposal.state === "active" && <VotePanel cfg={cfg} proposal={proposal} />}

        <Button
          variant="text"
          href={snapshotProposalUrl(cfg, proposal.id)}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="governance-proposal-link"
          sx={{ alignSelf: "flex-start", px: 0 }}
        >
          Open on Snapshot →
        </Button>
      </Stack>
    </Paper>
  );
};
