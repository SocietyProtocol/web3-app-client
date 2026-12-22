import { AuctionProvider } from "@/components/Auction/AuctionContext";
import { AuctionDetails } from "@/components/Auction/AuctionDetails";
import { AuctionDetailsSkeleton } from "@/components/Auction/AuctionDetailsSkeleton";
import { BubbleBase } from "@/components/Bubbles/BubbleBase";
import { MarkdownRenderer } from "@/components/MarkdownRenderer/MarkdownRenderer";
import { Page } from "@/components/Page/Page";
import { TokenIcon } from "@/components/TokenIcon/TokenIcon";
import { env } from "@/lib/env";
import { Box, Button, Card, Stack, Typography } from "@mui/material";
import { Suspense } from "react";

export const metadata = {
  title: "SPEC Token Auction",
  description: "Participate in the Society Protocol ICO Auction.",
};

// The auction is fetched in the browser only. This page is prerendered at build
// time, and useAuction never refetches (staleTime Infinity), so handing it a
// server-fetched auction would show build-time prices and orders.
export default function AuctionPage() {
  return (
    <Suspense fallback={<AuctionDetailsSkeleton />}>
      <AuctionProvider auctionId={env.auctionId}>
        <Page>
          <Box sx={{ maxWidth: 1143, mx: "auto" }}>
            {env.auctionId !== undefined ? (
              <AuctionDetails />
            ) : (
              <>
                <Typography
                  variant="h4"
                  component="h1"
                  color="primary.main"
                  sx={{ mb: 6 }}
                >
                  SPEC ICO Auction
                </Typography>
                <Stack
                  direction={{ xs: "column", lg: "row" }}
                  spacing={3}
                  alignItems={{ xs: "stretch", lg: "flex-start" }}
                >
                  <MarkdownRenderer
                    src="/api/copywriting/ico"
                    sx={{
                      flex: 1,
                      minWidth: 0,
                      "& p, & li": { color: "text.primary" },
                    }}
                  />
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
                        <Stack spacing={1.5} sx={{ width: "100%" }}>
                          <Button
                            href="/spec-token"
                            variant="contained"
                            fullWidth
                            sx={{ borderRadius: "50px" }}
                          >
                            View Tokenomics
                          </Button>
                          <Typography
                            variant="body2"
                            color="text.secondary"
                            sx={{ textAlign: "center" }}
                          >
                            Stay tuned for updates!
                          </Typography>
                        </Stack>
                      }
                    >
                      <Stack spacing={1}>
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
                        <Typography variant="body1" color="text.primary">
                          Coming soon
                        </Typography>
                      </Stack>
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
              </>
            )}
          </Box>
        </Page>
      </AuctionProvider>
    </Suspense>
  );
}
