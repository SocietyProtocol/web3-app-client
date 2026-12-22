"use client";

import { Box, Grid, Stack, Typography } from "@mui/material";
import { CommunityActivities } from "./Activity/CommunityActivities";
import { useCommunityDetailsContext } from "./CommunityDetails.context";

export function OverviewTab() {
  const { id, community } = useCommunityDetailsContext();

  return (
    <Stack spacing={4}>
      <Grid container spacing={3} alignItems="flex-start">
        <Grid size={{ xs: 12, sm: "auto" }}>
          <Stack
            sx={{
              minWidth: 86,
              px: 2,
              py: 1.25,
              borderRadius: "10px",
              backgroundColor: "background.paperDark",
              border: 1,
              borderColor: "divider",
            }}
          >
            <Typography
              variant="h4"
              sx={{
                fontSize: (theme) => theme.typography.pxToRem(28),
                fontWeight: 700,
                lineHeight: 1.2,
                color: "text.primary",
              }}
            >
              {community?.memberCount}
            </Typography>
            <Typography
              variant="body2"
              sx={{
                fontSize: (theme) => theme.typography.pxToRem(12),
                color: "text.secondary",
              }}
            >
              Members
            </Typography>
          </Stack>
        </Grid>

        {community?.description && (
          <Grid size={{ xs: 12, sm: "grow" }}>
            <Typography
              variant="subtitle1"
              sx={{ fontWeight: 700, fontSize: (theme) => theme.typography.pxToRem(16) }}
              gutterBottom
            >
              About
            </Typography>
            <Typography
              variant="body2"
              color="text.primary"
              sx={{ whiteSpace: "pre-wrap", fontSize: (theme) => theme.typography.pxToRem(14) }}
            >
              {community.description}
            </Typography>
          </Grid>
        )}
      </Grid>

      <Box>
        <Typography
          variant="subtitle1"
          sx={{ fontWeight: 700, fontSize: (theme) => theme.typography.pxToRem(16) }}
          gutterBottom
        >
          Recent Activity
        </Typography>
        <CommunityActivities communityId={id} />
      </Box>
    </Stack>
  );
}
