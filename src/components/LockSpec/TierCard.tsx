"use client";

import Image from "next/image";
import {
  alpha,
  Box,
  Card,
  CardActionArea,
  Skeleton,
  Stack,
  Typography,
} from "@mui/material";
import { TierConfig } from "./types";
import { FormattedNumber } from "../FormattedNumber/FormattedNumber";
import { SPEC_DECIMALS } from "./consts";

interface TierCardProps {
  tier: TierConfig;
  amount: bigint | undefined;
  loading?: boolean;
  selected: boolean;
  onSelect: () => void;
}

export const TierCard = ({
  tier,
  selected,
  onSelect,
  amount,
  loading,
}: TierCardProps) => {
  const { iconSrc, name, color, description } = tier;

  return (
    <Card
      elevation={0}
      sx={{
        flex: 1,
        bgcolor: (theme) =>
          selected ? alpha(theme.palette.background.highContrast, 0.28) : "transparent",
        border: "2px solid",
        borderColor: (theme) =>
          selected
            ? theme.palette.success.contrastText
            : alpha(theme.palette.primary.main, 0.12),
        borderRadius: 3,
        transition: "border-color 0.2s, background-color 0.2s",
      }}
    >
      <CardActionArea
        onClick={onSelect}
        aria-pressed={selected}
        sx={{
          px: 1.5,
          py: 1.5,
          height: "100%",
          borderRadius: 3,
        }}
      >
        <Stack spacing={1.5} alignItems="center">
          <Stack alignItems="center" spacing={0.75}>
            <Image src={iconSrc} alt={name} width={36} height={36} />
            <Typography
              sx={{
                color,
                fontWeight: 600,
                fontSize: "1.25rem",
                lineHeight: 1,
              }}
            >
              {name}
            </Typography>
          </Stack>

          {loading ? (
            <Skeleton width={100} height={32} />
          ) : (
            <FormattedNumber
              variant="h6"
              color="primary.main"
              sx={{ fontWeight: 700, textAlign: "center" }}
              value={amount}
              scaleDownDecimals={SPEC_DECIMALS}
              suffix="SPEC"
              hideTooltip
            />
          )}

          <Box sx={{ width: "100%" }}>
            <Typography
              variant="caption"
              color="primary.main"
              component="p"
              sx={{
                lineHeight: 1.35,
                fontSize: "11px",
              }}
            >
              {description}
            </Typography>
          </Box>
        </Stack>
      </CardActionArea>
    </Card>
  );
};
