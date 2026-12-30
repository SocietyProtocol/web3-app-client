import type { Metadata } from "next";
import InitColorSchemeScript from "@mui/material/InitColorSchemeScript";
import { inter, pptelegraf, spaceGrotesk } from "@/theme/fonts";
import { Suspense } from "react";
import { Providers } from "./providers";
import "@rainbow-me/rainbowkit/styles.css";
import "./globals.css";
import { LayoutContent } from "@/components/Layout/LayoutContent";
import { TopLoader } from "@/components/TopLoader/TopLoader";
import { HydrationBoundary, dehydrate } from "@tanstack/react-query";
import { getQueryClient } from "@/lib/tanstack-query";
import { fetchAuctionStatus } from "@/data/auction/utils";
import { auctionStatusQueryKey } from "@/data/auction/queryKeys";
import { env } from "@/lib/env";
import { releaseRenderWhenDone } from "@/lib/release-render";
import PostHogPageView from "@/components/PostHogPageView";

const metadata: Metadata = {
  title: {
    default: "Society Protocol",
    template: "%s | Society Protocol",
  },
  description:
    "A framework for creating Synchronized Network States. The future of human coordination.",
  keywords: [
    "Society Protocol",
    "Network States",
    "Synchronized States",
    "human coordination",
    "blockchain",
    "governance",
    "web3",
    "decentralized",
  ],
  icons: {
    icon: "/logo/logo-icon-dark.svg",
    apple: "/logo/logo-icon-dark.svg",
  },
};

// Next.js asks for the metadata in every render, but renders this layout only
// for a whole page, not for a click on a link or a prefetch.
export function generateMetadata(): Metadata {
  releaseRenderWhenDone();
  return metadata;
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const queryClient = getQueryClient();

  if (env.auctionId !== undefined) {
    // The status dot in the sidebar (useAuctionStatus), on every page. Not
    // the auction page's key: this is the four-field AuctionStatus shape.
    // The layout is rendered at build time and useAuctionStatus never
    // refetches, so only an indexed auction is handed over: its end time does
    // not change. Without one the browser asks for itself, or the dot would
    // stay inactive until the next deploy.
    const status = await fetchAuctionStatus(env.auctionId).catch(
      () => undefined,
    );
    if (status?.auctionDetail) {
      queryClient.setQueryData(auctionStatusQueryKey(env.auctionId), status);
    }
  } else {
    console.warn("Auction ID is not set. Skipping auction data prefetch.");
  }

  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${pptelegraf.variable} ${inter.variable} ${spaceGrotesk.variable}`}
        suppressHydrationWarning
      >
        <InitColorSchemeScript attribute="class" />
        <Providers>
          <HydrationBoundary state={dehydrate(queryClient)}>
            <Suspense fallback={null}>
              <TopLoader />
            </Suspense>
            <LayoutContent>{children}</LayoutContent>
            <Suspense fallback={null}>
              <PostHogPageView />
            </Suspense>
          </HydrationBoundary>
        </Providers>
      </body>
    </html>
  );
}
