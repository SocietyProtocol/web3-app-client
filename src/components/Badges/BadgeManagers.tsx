import { Box, Skeleton, Stack, Typography } from "@mui/material";
import { Hex } from "viem";
import { WithTooltip } from "../WithTooltip/WithTooltip";
import { UserHandle } from "../User/UserHandle";
import { BadgeData } from "@/data/badges/types";

interface BadgeManagersProps {
  label: string;
  tooltip: string;
  loading?: boolean;
  managers?: BadgeData["managers"];
}

export const BadgeManagers = ({
  label,
  tooltip,
  loading = false,
  managers,
}: BadgeManagersProps) => {
  return (
    <Stack
      spacing={1}
      alignItems="flex-start"
      data-testid="badge-managers"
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
        {managers?.length === 0 ? (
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
              Managers:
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
              {loading ? (
                <Skeleton width={100} height={20} />
              ) : (
                managers?.map(({ id, name, imageUrl, bio }) => (
                  <UserHandle
                    key={id}
                    id={id as Hex}
                    name={name}
                    bio={bio}
                    imageUrl={imageUrl}
                    size="small"
                    highlightYou
                    showPreview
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
