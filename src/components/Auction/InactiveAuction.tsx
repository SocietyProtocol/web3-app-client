"use client";

import { Box, Button, Card, Stack, styled, Typography } from "@mui/material";
import Link from "next/link";
import { AuctionHeader } from "./AuctionHeader";
import { CountDown } from "./CountDown";
import { BubbleBase } from "../Bubbles/BubbleBase";
import { TokenIcon } from "../TokenIcon/TokenIcon";

const formatAuctionDate = (timestamp: number): string => {
  const date = new Date(timestamp * 1000);

  const options: Intl.DateTimeFormatOptions = {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "Europe/Paris", // CET timezone
  };

  const dateStr = date.toLocaleDateString("en-US", options);

  // Get the hour in CET timezone
  const hour = parseInt(
    date.toLocaleTimeString("en-US", {
      hour: "numeric",
      hour12: false,
      timeZone: "Europe/Paris",
    }),
    10,
  );

  let timeStr = "";
  if (hour === 0) {
    timeStr = "at midnight CET";
  } else if (hour === 12) {
    timeStr = "at noon CET";
  } else if (hour < 12) {
    timeStr = `at ${hour} AM CET`;
  } else {
    timeStr = `at ${hour - 12} PM CET`;
  }

  return `${dateStr}, ${timeStr}`;
};

const StyledList = styled("ol")(({ theme }) => ({
  paddingLeft: theme.spacing(3),
  marginTop: theme.spacing(2),
  color: theme.palette.primary.main,
  "& li": {
    marginBottom: theme.spacing(1),
  },
}));

export const InactiveAuction = () => {
  const startTimestamp = 1772323200;
  return (
    <Box
      sx={{
        display: "flex",
        flexDirection: "column",
        alignItems: "stretch",
        gap: { xs: 3, sm: 4, md: 6 },
      }}
    >
      <AuctionHeader networkName="Mainnet" id={1} />

      <Stack
        direction="row"
        spacing={{ xs: 2, md: 1 }}
        alignItems="center"
        justifyContent="center"
      >
        <CountDown
          endTimestamp={startTimestamp}
          title={`The auction kicks off on ${formatAuctionDate(
            startTimestamp,
          )}!`}
        />
      </Stack>
      <Stack
        direction={{ xs: "column", lg: "row" }}
        spacing={{ xs: 3, sm: 4, lg: 3 }}
        alignItems={{ xs: "stretch", lg: "flex-start" }}
        sx={{
          padding: { xs: 2, sm: 3, lg: 0 },
        }}
      >
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Box mb={{ xs: 4, md: 6 }}>
            <Typography
              variant="h6"
              color="primary.main"
              sx={{ fontSize: { xs: "1.125rem", sm: "1.25rem" } }}
            >
              SPEC Token fundamentals
            </Typography>
            <Typography
              sx={{ marginTop: 2, fontSize: { xs: "0.875rem", sm: "1rem" } }}
            >
              Build your own society with modular governance, automated trust,
              and sybil-resistant identities. The protocol works like a civic
              operating system: communities, currencies, laws, and
              membership—defined in code.
            </Typography>
          </Box>
          <Box>
            <Typography
              variant="h6"
              color="primary.main"
              sx={{ fontSize: { xs: "1.125rem", sm: "1.25rem" } }}
            >
              Tokenomics & governance
            </Typography>
            <StyledList>
              <li>
                Fairness: Each participant in society should retain status /
                value equal to their contribution to society, at each point in
                time.
              </li>
              <li>
                Alignment: There are two inherently competing interests which
                must both be balanced and aligned: the individual desire and the
                societal interest. The goal of alignment is to make it such that
                each individual&apos;s optimal game theoretic move is the same
                as the optimal move for the society as a whole.
              </li>
              <li>
                Agency: We believe that agency and decentralization of control
                enables more potential actions for every individual, increasing
                human potential.
              </li>
            </StyledList>
          </Box>
        </Box>

        <Stack
          spacing={3}
          sx={{
            width: { xs: "100%", lg: 330 },
            maxWidth: { xs: "100%", lg: 330 },
            flexShrink: 0,
          }}
        >
          <BubbleBase
            sx={{
              width: "100%",
              "& .MuiCardHeader-root": {
                p: 3,
                pb: 0,
              },
              "& > .MuiCardContent-root": {
                p: 3,
                pt: 1.25,
                pb: 1.25,
              },
              "& > .MuiCardActions-root": {
                p: 3,
                pt: 1.25,
              },
            }}
            actions={
              <Button
                component={Link}
                href="/spec-token"
                variant="contained"
                fullWidth
                sx={{ borderRadius: "50px" }}
              >
                View Tokenomics
              </Button>
            }
          >
            <Typography
              variant="h4"
              component="h2"
              color="primary.main"
              sx={{
                fontSize: { xs: "1.75rem", sm: "2.375rem" },
                fontWeight: 400,
                lineHeight: 1.15,
              }}
            >
              Tokenomics
            </Typography>
          </BubbleBase>

          <Card
            variant="bubble"
            sx={{
              backgroundColor: "background.bubble",
              borderColor: "border.bubble",
              borderRadius: "38px",
              p: 3,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 2,
            }}
          >
            <Typography
              sx={{
                fontSize: "1.125rem",
                fontWeight: 400,
                lineHeight: 1.3,
                color: "primary.main",
              }}
            >
              Bid with USDC and get SPEC
            </Typography>
            <TokenIcon symbol="spec" size={38} />
          </Card>
        </Stack>
      </Stack>
    </Box>
  );
};
