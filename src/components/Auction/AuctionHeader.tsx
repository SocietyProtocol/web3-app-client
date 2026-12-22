"use client";

import { Button, Stack, Typography } from "@mui/material";
import Link from "next/link";
import { TokenIcon } from "@/components/TokenIcon/TokenIcon";
import { CopyButton } from "@/components/CopyButton/CopyButton";

// Links to the in-app tokenomics page until a static PDF URL is published.
const SPEC_TOKENOMICS_URL = "/spec-token";

export interface AuctionHeaderProps {
  networkName?: string;
  id?: number;
  active?: boolean;
}

export const AuctionHeader = ({
  networkName,
  id,
  active = false,
}: AuctionHeaderProps) => {
  return (
    <Stack
      direction={{ xs: "column", md: "row" }}
      spacing={{ xs: 2, md: 3 }}
      alignItems={{ xs: "flex-start", md: "center" }}
      justifyContent="space-between"
      width="100%"
    >
      <Stack direction="row" spacing={{ xs: 2, sm: 3 }} alignItems="center">
        <TokenIcon symbol="spec" size={38} />

        <Stack spacing={1}>
          <Typography
            variant="h4"
            component="h1"
            color="primary.main"
            sx={{
              fontSize: { xs: "1.5rem", sm: "2rem", md: "2.375rem" },
              lineHeight: 1,
            }}
          >
            SPEC Token Auction
          </Typography>
          {active && (
            <Stack direction="row" spacing={0.5} alignItems="center">
              <Typography
                variant="subtitle1"
                color="primary.main"
                component="div"
                sx={{
                  fontSize: { xs: "0.875rem", sm: "0.9375rem" },
                  fontWeight: 400,
                  lineHeight: 1,
                }}
              >
                {networkName} - Auction id #{id}
              </Typography>
              {id !== undefined && (
                <CopyButton
                  textToCopy={String(id)}
                  size="medium"
                  tooltipText="Copy auction ID"
                />
              )}
            </Stack>
          )}
        </Stack>
      </Stack>

      {active && (
        <Button
          component={Link}
          href={SPEC_TOKENOMICS_URL}
          variant="outlined"
          sx={{
            borderRadius: "50px",
            height: 48,
            px: 2,
            whiteSpace: "nowrap",
            flexShrink: 0,
            width: { xs: "100%", sm: "auto" },
          }}
        >
          SPEC Tokenomics
        </Button>
      )}
    </Stack>
  );
};
