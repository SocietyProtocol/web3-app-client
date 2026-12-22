"use client";

import { Box, Button, Card, Typography } from "@mui/material";
import Image from "next/image";
import { UserList } from "../User/UserList";
import { env } from "@/lib/env";
import { MarkdownRenderer } from "@/components/MarkdownRenderer/MarkdownRenderer";
import { useBadge } from "@/data/badges/useBadge";
import { GOVERNOR_BADGE_ID } from "@/consts/badges";
import {
  useBadgeHolderBalances,
  useBadgeTotalSupplies,
} from "@/data/badges/useBadgeQuantities";
import { HolderAmountChip } from "../Badges/HolderAmountChip";
import { useChainVar } from "@/hooks/useChainVar";
import { useMemo } from "react";
import { ErrorDisplay } from "../ErrorBoundary/ErrorDisplay";

const ctaCardSx = {
  backgroundColor: "background.page",
  p: 3,
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: "10px",
  width: "100%",
} as const;

const ctaButtonSx = {
  width: { xs: "100%", sm: "auto" },
  fontSize: { xs: "0.875rem", sm: "1rem" },
  whiteSpace: "nowrap",
  mt: 1,
} as const;

const ctaHeadingSx = {
  fontSize: { xs: "1.75rem", sm: "2.375rem" },
  fontWeight: 400,
  lineHeight: 1.15,
  color: "primary.main",
} as const;

const governorsSectionSx = {
  marginTop: 8.75,
  "& > div:first-of-type": {
    alignItems: "center",
    mb: 3,
  },
  "& > div:first-of-type .MuiTypography-h6": {
    fontSize: "18px",
    lineHeight: "24px",
    fontWeight: 700,
    color: "primary.100",
  },
  "& > div:first-of-type .MuiButton-root": {
    height: 32,
    fontSize: "12px",
    lineHeight: "24px",
    px: 1.5,
    py: 0.5,
  },
  "& > div:last-of-type": {
    gap: 3,
  },
  "& .MuiPaper-root": {
    backgroundImage: "none",
  },
  "& [data-testid='governance-voting-power']": {
    backgroundColor: "transparent",
    color: "#CCCCCC",
    fontSize: "10px",
    lineHeight: "12px",
    height: "auto",
    "& .MuiChip-label": {
      px: 0,
      lineHeight: "12px",
    },
  },
} as const;

export const Governance = () => {
  const governorBadgeId = useChainVar(GOVERNOR_BADGE_ID);
  const { data, isLoading, isError, error, refetch } =
    useBadge(governorBadgeId);
  const governors = useMemo(() => data?.badge?.holders ?? [], [data]);
  const governorIds = useMemo(() => governors.map((g) => g.id), [governors]);
  const { balances } = useBadgeHolderBalances(governorBadgeId, governorIds);
  const { supplies } = useBadgeTotalSupplies([governorBadgeId]);
  const totalSupply = supplies.get(governorBadgeId);

  return (
    <Box>
      <Box
        sx={{
          display: "flex",
          flexDirection: { xs: "column", lg: "row" },
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: 3,
        }}
      >
        <Box
          sx={{
            flex: 1,
            minWidth: 0,
            display: "flex",
            flexDirection: "column",
            gap: 4,
          }}
        >
          <MarkdownRenderer
            src="/api/copywriting/governance"
            replacements={{ snapshotSpecUrl: env.snapshotSpecUrl }}
            sx={{ maxWidth: 680, "& p, & li": { color: "text.primary" } }}
          />
        </Box>
        <Box
          sx={{
            display: "flex",
            flexDirection: "column",
            gap: 3,
            width: { xs: "100%", lg: 354 },
            flexShrink: 0,
          }}
        >
          <Card variant="bubble" sx={ctaCardSx}>
            <Image
              src="/logo/logo-icon-dark.svg"
              alt="Society Protocol Logo"
              width={32}
              height={32}
              priority
              style={{ width: 32, height: 32 }}
            />
            <Typography variant="h4" component="h2" sx={ctaHeadingSx}>
              Governance
            </Typography>
            <Button
              variant="contained"
              sx={ctaButtonSx}
              href={env.snapshotUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Check Snapshot →
            </Button>
          </Card>

          <Card variant="bubble" sx={ctaCardSx}>
            <Image
              src="/logo/logo-icon-dark.svg"
              alt="Society Protocol Logo"
              width={32}
              height={32}
              priority
              style={{ width: 32, height: 32 }}
            />
            <Typography variant="h4" component="h2" sx={ctaHeadingSx}>
              Expression of Feedback
            </Typography>
            <Button
              variant="contained"
              sx={ctaButtonSx}
              href={env.snapshotSpecUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              SPEC Token Snapshot →
            </Button>
          </Card>
        </Box>
      </Box>

      {/* A failed query has no holders: show the error, not "No governors found". */}
      {isError && !data ? (
        <Box data-testid="governance-governors" sx={{ marginTop: 8.75 }}>
          <Typography
            variant="h6"
            sx={{
              fontSize: "18px",
              lineHeight: "24px",
              fontWeight: 700,
              color: "primary.100",
              mb: 3,
            }}
          >
            Governors
          </Typography>
          <ErrorDisplay
            error={error}
            action={
              <Button onClick={() => refetch()} variant="contained">
                Retry
              </Button>
            }
          />
        </Box>
      ) : (
        <UserList
          title="Governors"
          testId="governance-governors"
          users={governors}
          loading={isLoading}
          noUsersFoundText="No governors found"
          modalTitle="Governors"
          enableSearch
          enableSort
          viewAllButtonText={
            isLoading
              ? "View All Governors"
              : `View All Governors (${governors.length})`
          }
          andMoreText="And {count} more governors..."
          renderUserExtra={(user) => {
            const count = balances.get(user.id.toLowerCase());
            return count === undefined ? null : (
              <HolderAmountChip
                count={count}
                total={totalSupply}
                showPercent
                testId="governance-voting-power"
              />
            );
          }}
          sx={governorsSectionSx}
        />
      )}
    </Box>
  );
};
