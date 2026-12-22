import { Box, Skeleton, Stack, Typography } from "@mui/material";
import { Badge } from "../../../.graphclient";
import { BadgeHandle } from "./BadgeHandle";
import { WithTooltip } from "../WithTooltip/WithTooltip";

interface BadgePermissionsProps {
  label: string;
  tooltip: string;
  isLoading?: boolean;
  permissionBadges?: Array<
    Pick<Badge, "id" | "name"> & {
      profileUser?: {
        name?: string | null;
      } | null;
    }
  >;
}

export const BadgePermissions = ({
  label,
  tooltip,
  isLoading = false,
  permissionBadges,
}: BadgePermissionsProps) => {
  return (
    <Stack
      spacing={1}
      alignItems="flex-start"
      data-testid="badge-permission"
      sx={{ width: "100%" }}
    >
      <WithTooltip
        variant="body1"
        sx={{
          fontWeight: 700,
          color: "text.primary",
          fontSize: (theme) => theme.typography.pxToRem(16),
        }}
        tooltip={tooltip}
      >
        {label}
      </WithTooltip>
      <Stack
        direction="row"
        spacing={2}
        alignItems="center"
        sx={{
          width: "100%",
          minHeight: 56,
          px: 1.5,
          py: 1,
          borderRadius: "8px",
          bgcolor: "background.input",
          border: "1px solid rgba(0, 0, 0, 0.1)",
        }}
      >
        {permissionBadges?.length === 0 ? (
          <Typography
            variant="body2"
            sx={{
              color: "text.primary",
              whiteSpace: "nowrap",
            }}
          >
            No one
          </Typography>
        ) : (
          <>
            <Typography
              variant="body2"
              sx={{
                color: "text.primary",
                whiteSpace: "nowrap",
              }}
            >
              Holders of:
            </Typography>
            <Box
              sx={{
                display: "flex",
                flexDirection: "row",
                alignItems: "center",
                gap: 1,
                rowGap: 1,
                flexWrap: "wrap",
              }}
            >
              {isLoading ? (
                <Skeleton width={100} height={20} />
              ) : (
                permissionBadges?.map(({ id, name, profileUser }) => (
                  <BadgeHandle
                    key={id}
                    id={id}
                    name={name}
                    profileUser={profileUser}
                    link
                  />
                ))
              )}
            </Box>
          </>
        )}
      </Stack>
    </Stack>
  );
};
