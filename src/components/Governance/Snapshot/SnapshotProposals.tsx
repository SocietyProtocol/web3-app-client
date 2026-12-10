"use client";

import { Box, Button, Skeleton, Stack, Typography } from "@mui/material";
import { snapshotSpaces } from "@/data/snapshot/config";
import { useSnapshotProposals, useSnapshotSpace } from "@/data/snapshot/useSnapshot";
import type { SnapshotSpaceKey } from "@/lib/snapshot/types";
import { ErrorDisplay } from "../../ErrorBoundary/ErrorDisplay";
import { SnapshotProposalCard } from "./SnapshotProposalCard";

/**
 * The latest proposals of one Snapshot space, read from the hub. Hidden when
 * the space is not configured; the page's Snapshot buttons stay either way.
 */
export const SnapshotProposals = ({
  spaceKey,
  title,
  testId,
}: {
  spaceKey: SnapshotSpaceKey;
  title: string;
  testId: string;
}) => {
  const cfg = snapshotSpaces[spaceKey];
  const space = useSnapshotSpace(cfg);
  const proposals = useSnapshotProposals(cfg);

  if (!cfg) return null;

  const isError = (space.isError && space.data === undefined) || (proposals.isError && !proposals.data);
  const isLoading = space.isPending || proposals.isPending;

  let content: React.ReactNode;
  if (isError) {
    content = (
      <ErrorDisplay
        error={space.error ?? proposals.error}
        action={
          <Button
            onClick={() => {
              if (space.isError) void space.refetch();
              if (proposals.isError) void proposals.refetch();
            }}
            variant="contained"
          >
            Retry
          </Button>
        }
      />
    );
  } else if (isLoading) {
    content = (
      <Stack spacing={2} data-testid={`${testId}-loading`}>
        <Skeleton variant="rounded" height={120} />
        <Skeleton variant="rounded" height={120} />
      </Stack>
    );
  } else if (space.data === null) {
    content = (
      <Stack spacing={1} data-testid={`${testId}-unavailable`}>
        <Typography variant="body2">
          Proposals for this space aren&apos;t available in this environment.
        </Typography>
        <Button
          variant="outlined"
          href={cfg.linkUrl}
          target="_blank"
          rel="noopener noreferrer"
          sx={{ alignSelf: "flex-start", width: { xs: "100%", sm: "auto" } }}
        >
          Open on Snapshot →
        </Button>
      </Stack>
    );
  } else {
    const list = proposals.data ?? [];
    content = (
      <Stack spacing={2}>
        {list.length === 0 && (
          <Typography variant="body2" color="text.secondary">
            No proposals yet.
          </Typography>
        )}
        {list.slice(0, 10).map((proposal) => (
          <SnapshotProposalCard key={proposal.id} cfg={cfg} proposal={proposal} />
        ))}
        <Button
          variant="text"
          href={cfg.linkUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid={`${testId}-all`}
          sx={{ alignSelf: "flex-start", px: 0 }}
        >
          All proposals on Snapshot →
        </Button>
      </Stack>
    );
  }

  return (
    <Box data-testid={testId} sx={{ marginTop: 10 }}>
      <Typography variant="h6" component="h2" sx={{ fontWeight: 700, mb: 2 }}>
        {title}
      </Typography>
      {content}
    </Box>
  );
};
