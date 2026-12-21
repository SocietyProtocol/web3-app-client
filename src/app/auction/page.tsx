import { AuctionProvider } from "@/components/Auction/AuctionContext";
import { AuctionDetails } from "@/components/Auction/AuctionDetails";
import { AuctionDetailsSkeleton } from "@/components/Auction/AuctionDetailsSkeleton";
import { BubbleBase } from "@/components/Bubbles/BubbleBase";
import { MarkdownRenderer } from "@/components/MarkdownRenderer/MarkdownRenderer";
import { Page } from "@/components/Page/Page";
import { env } from "@/lib/env";
import { Box, Stack, Typography } from "@mui/material";
import { Suspense } from "react";

export const metadata = {
  title: "SPEC Token Auction",
  description: "Participate in the Society Protocol IOC Auction.",
};

// The auction is fetched in the browser only. This page is prerendered at build
// time, and useAuction never refetches (staleTime Infinity), so handing it a
// server-fetched auction would show build-time prices and orders.
export default function AuctionPage() {
  return (
    <Suspense fallback={<AuctionDetailsSkeleton />}>
      <AuctionProvider auctionId={env.auctionId}>
        <Page>
          <Box sx={{ maxWidth: 1100, mx: "auto" }}>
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
                  spacing={4}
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
                  <BubbleBase
                    sx={{
                      width: { xs: "100%", lg: 320 },
                      maxWidth: { xs: "100%", lg: 320 },
                      flexShrink: 0,
                    }}
                    actions={
                      <Typography variant="body1" sx={{ mt: 2 }}>
                        Stay tuned for updates!
                      </Typography>
                    }
                  >
                    <Typography variant="h4" component="p">
                      Coming soon
                    </Typography>
                  </BubbleBase>
                </Stack>
              </>
            )}
          </Box>
        </Page>
      </AuctionProvider>
    </Suspense>
  );
}
