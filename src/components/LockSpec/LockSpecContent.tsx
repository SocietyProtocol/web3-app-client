"use client";

import { useAccount } from "wagmi";
import { LockSpec } from "./LockSpec";
import { ClaimSpec } from "./ClaimSpec";
import { LockHistory } from "./LockHistory/LockHistory";
import { ContentGuard } from "@/components/Bubbles/ContentGuard";
import { Box, Paper, Stack, Tab, Tabs, Typography } from "@mui/material";
import { parseAsStringEnum, useQueryState } from "nuqs";
import { LockSpecTab } from "./types";
import { useCurrentLock } from "./useCurrentLock";

const TAB_MAX_WIDTH: Record<LockSpecTab, number> = {
  [LockSpecTab.LOCK]: 781,
  [LockSpecTab.CLAIM]: 512,
  [LockSpecTab.HISTORY]: 680,
};

export const LockSpecContent = () => {
  const { address } = useAccount();
  const { canClaim } = useCurrentLock({ address });

  const [tab, setTab] = useQueryState(
    "tab",
    parseAsStringEnum([
      LockSpecTab.LOCK,
      LockSpecTab.CLAIM,
      LockSpecTab.HISTORY,
    ]).withDefault(LockSpecTab.LOCK),
  );

  const isClaimSelected = tab === LockSpecTab.CLAIM;

  return (
    <Stack
      spacing={{ xs: 4, md: 6 }}
      sx={{
        py: { xs: 2, md: 3 },
        px: { xs: 2, sm: 0 },
        width: "100%",
        alignItems: "center",
        position: "relative",
        minHeight: "800px",
      }}
    >
      <Typography
        variant="h4"
        component="h1"
        color="primary.main"
        sx={{ fontSize: { xs: "1.75rem", sm: "2.375rem" } }}
      >
        Lock SPEC
      </Typography>
      <Stack
        spacing="36px"
        sx={{
          maxWidth: TAB_MAX_WIDTH[tab],
          width: "100%",
          transition: "max-width 0.2s ease",
        }}
      >
        <ContentGuard requireNetwork requireAccount>
          <Tabs
            className="pill fullwidth highcontrast"
            value={tab}
            onChange={(_, newValue) => setTab(newValue)}
            sx={{
              minHeight: "44px",
              p: "2px",
              "& .MuiTabs-indicator": {
                borderRadius: "23px",
              },
              "& .MuiTab-root": {
                minHeight: "40px",
                fontSize: "1rem",
                fontWeight: 500,
                lineHeight: "24px",
                textTransform: "none",
                "&.Mui-selected": {
                  color: "#FFFFFF",
                },
              },
            }}
          >
            <Tab label="Lock" value={LockSpecTab.LOCK} disableRipple />
            <Tab
              label={
                <Box
                  component="span"
                  sx={{
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 0.75,
                  }}
                >
                  <span>Claim</span>
                  {canClaim && (
                    <Box
                      component="span"
                      aria-hidden="true"
                      data-testid="lock-spec-claim-ready-badge"
                      sx={{
                        color: isClaimSelected
                          ? "success.contrastText"
                          : "success.main",
                        fontSize: "10px",
                        fontWeight: 600,
                        lineHeight: 1,
                        letterSpacing: "0.04em",
                      }}
                    >
                      READY
                    </Box>
                  )}
                </Box>
              }
              aria-label="Claim"
              aria-description={canClaim ? "Claim ready" : undefined}
              value={LockSpecTab.CLAIM}
              disableRipple
            />
            <Tab label="History" value={LockSpecTab.HISTORY} disableRipple />
          </Tabs>

          <Paper
            elevation={0}
            sx={{
              padding: { xs: 2, sm: 3 },
              width: "100%",
              borderRadius: "16px",
              display: "flex",
              flexDirection: "column",
              gap: tab === LockSpecTab.CLAIM ? "27px" : 3,
              bgcolor: "rgba(255, 255, 255, 0.10)",
              backdropFilter: "blur(12px)",
            }}
          >
            {tab === LockSpecTab.LOCK && <LockSpec />}

            {tab === LockSpecTab.CLAIM && <ClaimSpec />}

            {tab === LockSpecTab.HISTORY && <LockHistory />}
          </Paper>
        </ContentGuard>
      </Stack>
    </Stack>
  );
};
