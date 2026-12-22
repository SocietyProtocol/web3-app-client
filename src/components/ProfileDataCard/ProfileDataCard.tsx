import { Box, Button, Chip, Grid, Paper, Typography } from "@mui/material";
import Link from "next/link";
import NorthEastIcon from "@mui/icons-material/NorthEast";
import { AddressDisplay } from "../AddressDisplay/AddressDisplay";
import { DataItem } from "./DataItem";
import { CopyButton } from "../CopyButton/CopyButton";
import { Address } from "viem";
import { ReferredBy } from "./ReferredBy";
import { ProtocolRole } from "../../../.graphclient";
import { getRolePills } from "./rolePills";

interface ProfileDataCardProps {
  address: Address;
  profileId?: string;
  /** Optional protocol roles rendered as Figma pills once queried. */
  protocolRoles?: readonly (ProtocolRole | string)[] | null;
  readonly?: boolean;
}

export const ProfileDataCard = ({
  address,
  profileId,
  protocolRoles,
  readonly = false,
}: ProfileDataCardProps) => {
  const rolePills = getRolePills(protocolRoles);

  return (
    <Paper
      elevation={1}
      sx={{
        p: 2,
        borderRadius: "8px",
        boxShadow: "none",
        flex: 1,
        width: "100%",
        minWidth: 0,
        overflow: "hidden",
      }}
    >
      <Grid
        container
        spacing={3}
        columns={{
          xs: 1,
          lg: 2,
        }}
        sx={{
          height: "100%",
        }}
      >
        <Grid
          size={1}
          container
          direction="column"
          spacing={3}
          overflow="hidden"
        >
          <DataItem label="Associated address:">
            <AddressDisplay
              address={address}
              sx={{
                color: "text.primary",
              }}
              showCopy
              showLink
            />
          </DataItem>

          {rolePills.length > 0 && (
            <Box
              data-testid="profile-role-pills"
              sx={{
                display: "flex",
                flexWrap: "wrap",
                gap: 2,
              }}
            >
              {rolePills.map((pill) => (
                <Chip
                  key={pill.role}
                  label={pill.label}
                  size="small"
                  sx={{
                    height: 27,
                    borderRadius: "30px",
                    backgroundColor: pill.backgroundColor,
                    color: pill.color,
                    fontSize: (theme) => theme.typography.pxToRem(14),
                    fontWeight: 400,
                    "& .MuiChip-label": {
                      px: 1,
                      py: 0.5,
                    },
                  }}
                />
              ))}
            </Box>
          )}

          <DataItem label="Profile ID:">
            <Typography
              component="div"
              variant="body1"
              sx={{
                fontSize: (theme) => theme.typography.pxToRem(16),
                fontWeight: 500,
                color: "text.primary",
                display: "flex",
                alignItems: "center",
                gap: 1,
              }}
            >
              {!profileId || profileId === "0" ? "N/A" : `#${profileId}`}
              {profileId && profileId !== "0" && (
                <CopyButton
                  textToCopy={`#${profileId}`}
                  tooltipText="Copy profile ID"
                />
              )}
            </Typography>
          </DataItem>
        </Grid>
        <Grid size={1} container direction="column" spacing={3}>
          <ReferredBy userAddress={address} />
          {!readonly && (
            <Button
              component={Link}
              href="/referrals"
              variant="outlined"
              size="small"
              endIcon={<NorthEastIcon sx={{ fontSize: 16 }} />}
              sx={{ alignSelf: "flex-start" }}
            >
              Manage referrals
            </Button>
          )}
        </Grid>
      </Grid>
    </Paper>
  );
};
