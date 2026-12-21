"use client";

import { Stack } from "@mui/material";
import { TierCard } from "./TierCard";
import { TIERS } from "./consts";
import { TierId } from "./types";
import { useLockParameters } from "./useLockParameters";

interface TierSelectorProps {
  selectedTierId: TierId;
  onSelect: (tierId: TierId) => void;
  /** Limits the cards shown, e.g. to the tiers an active lock can upgrade to. */
  tierIds?: TierId[];
}

export const TierSelector = ({
  selectedTierId,
  onSelect,
  tierIds,
}: TierSelectorProps) => {
  const { tierAmounts } = useLockParameters();

  return (
    <Stack
      direction={{ xs: "column", sm: "row" }}
      spacing={1.5}
      sx={{ width: "100%" }}
    >
      {TIERS.filter((tier) => !tierIds || tierIds.includes(tier.id)).map(
        (tier) => (
          <TierCard
            key={tier.id}
            tier={tier}
            selected={selectedTierId === tier.id}
            onSelect={() => onSelect(tier.id)}
            amount={tierAmounts[tier.id]?.data}
            loading={tierAmounts[tier.id]?.isLoading}
          />
        ),
      )}
    </Stack>
  );
};
