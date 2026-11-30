import { beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactNode } from "react";
import {
  HydrationBoundary,
  QueryClient,
  hydrate,
  type DehydratedState,
} from "@tanstack/react-query";
import { auctionQueryKey, auctionStatusQueryKey } from "@/data/auction/queryKeys";

// The root layout and the auction page are async server components: they are
// called as functions and the dehydrated state they hand to the browser is
// read from the HydrationBoundary in the tree they return.
const AUCTION_ID = 7;
const fullAuction = {
  auctionDetail: { id: "7", auctionId: "7", orders: [], exactOrder: null },
};
const statusOnly = {
  auctionDetail: { id: "7", auctionId: "7", chainId: "1", endTimeTimestamp: "1" },
};

const auction = vi.hoisted(() => ({
  fetchAuction: vi.fn(),
  fetchAuctionStatus: vi.fn(),
}));

vi.mock("@/data/auction/utils", () => auction);
vi.mock("@/lib/env", () => ({ env: { auctionId: 7 } }));
vi.mock("@/theme/fonts", () => ({
  inter: { variable: "" },
  pptelegraf: { variable: "" },
  spaceGrotesk: { variable: "" },
}));
vi.mock("@mui/material/InitColorSchemeScript", () => ({ default: () => null }));
vi.mock("@rainbow-me/rainbowkit/styles.css", () => ({}));
vi.mock("../globals.css", () => ({}));
vi.mock("../providers", () => ({ Providers: () => null }));
vi.mock("@/components/Layout/LayoutContent", () => ({ LayoutContent: () => null }));
vi.mock("@/components/TopLoader/TopLoader", () => ({ TopLoader: () => null }));
vi.mock("@/components/PostHogPageView", () => ({ default: () => null }));
vi.mock("@/components/Auction/AuctionContext", () => ({ AuctionProvider: () => null }));
vi.mock("@/components/Auction/AuctionDetails", () => ({ AuctionDetails: () => null }));
vi.mock("@/components/Auction/AuctionDetailsSkeleton", () => ({
  AuctionDetailsSkeleton: () => null,
}));
vi.mock("@/components/Bubbles/BubbleBase", () => ({ BubbleBase: () => null }));
vi.mock("@/components/MarkdownRenderer/MarkdownRenderer", () => ({
  MarkdownRenderer: () => null,
}));
vi.mock("@/components/Page/Page", () => ({ Page: () => null }));

const { default: RootLayout } = await import("../layout");
const { default: AuctionPage } = await import("../auction/page");

/** The state of every HydrationBoundary in the tree, outermost first. */
const dehydratedStates = (node: ReactNode): DehydratedState[] => {
  if (Array.isArray(node)) return node.flatMap(dehydratedStates);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  const own =
    node.type === HydrationBoundary ? [node.props.state as DehydratedState] : [];
  return [...own, ...dehydratedStates(node.props.children as ReactNode)];
};

/** The browser's cache after it hydrated what the server handed over. */
const browserCache = (states: DehydratedState[]) => {
  const client = new QueryClient();
  for (const state of states) hydrate(client, state);
  return client;
};

describe("auction data handed from the server to the browser", () => {
  beforeEach(() => {
    auction.fetchAuction.mockReset().mockResolvedValue(fullAuction);
    auction.fetchAuctionStatus.mockReset().mockResolvedValue(statusOnly);
  });

  it("the layout seeds the status under the key useAuctionStatus reads, not the auction's", async () => {
    const tree = await RootLayout({ children: null });
    const cache = browserCache(dehydratedStates(tree));

    expect(cache.getQueryData(auctionStatusQueryKey(AUCTION_ID))).toEqual(statusOnly);
    // useAuction never refetches (staleTime Infinity), so status-shaped data
    // here would stand in for the full auction on the auction page.
    expect(cache.getQueryData(auctionQueryKey(AUCTION_ID))).toBeUndefined();
  });

  it("the auction page hands over the full auction it prefetched", async () => {
    const tree = await AuctionPage();
    const cache = browserCache(dehydratedStates(tree));

    expect(auction.fetchAuction).toHaveBeenCalledWith(AUCTION_ID);
    expect(cache.getQueryData(auctionQueryKey(AUCTION_ID))).toEqual(fullAuction);
  });

  it("the auction page under the layout ends with the full auction and the status apart", async () => {
    const layout = dehydratedStates(await RootLayout({ children: null }));
    const page = dehydratedStates(await AuctionPage());
    const cache = browserCache([...layout, ...page]);

    expect(cache.getQueryData(auctionQueryKey(AUCTION_ID))).toEqual(fullAuction);
    expect(cache.getQueryData(auctionStatusQueryKey(AUCTION_ID))).toEqual(statusOnly);
  });
});
