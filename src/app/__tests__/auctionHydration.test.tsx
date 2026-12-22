import { beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactNode } from "react";
import {
  HydrationBoundary,
  QueryClient,
  hydrate,
  type DehydratedState,
} from "@tanstack/react-query";
import {
  auctionQueryKey,
  auctionStatusQueryKey,
} from "@/data/auction/queryKeys";

// The root layout and the auction page are async server components: they are
// called as functions and the dehydrated state they hand to the browser is
// read from the HydrationBoundary in the tree they return.
const AUCTION_ID = 7;
const fullAuction = {
  auctionDetail: { id: "7", auctionId: "7", orders: [], exactOrder: null },
};
const statusOnly = {
  auctionDetail: {
    id: "7",
    auctionId: "7",
    chainId: "1",
    endTimeTimestamp: "1",
  },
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
vi.mock("@/components/Layout/LayoutContent", () => ({
  LayoutContent: () => null,
}));
vi.mock("@/components/TopLoader/TopLoader", () => ({ TopLoader: () => null }));
vi.mock("@/components/PostHogPageView", () => ({ default: () => null }));
vi.mock("@/components/Auction/AuctionContext", () => ({
  AuctionProvider: () => null,
}));
vi.mock("@/components/Auction/AuctionDetails", () => ({
  AuctionDetails: () => null,
}));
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
    node.type === HydrationBoundary
      ? [node.props.state as DehydratedState]
      : [];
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

    expect(cache.getQueryData(auctionStatusQueryKey(AUCTION_ID))).toEqual(
      statusOnly,
    );
    // useAuction never refetches (staleTime Infinity), so status-shaped data
    // here would stand in for the full auction on the auction page.
    expect(cache.getQueryData(auctionQueryKey(AUCTION_ID))).toBeUndefined();
  });

  it("the layout hands over no status when the auction is not indexed yet", async () => {
    // useAuctionStatus never refetches and the layout is rendered at build
    // time: a null status handed over would keep the dot inactive until the
    // next deploy, so the browser must ask for itself.
    auction.fetchAuctionStatus.mockResolvedValue({ auctionDetail: null });
    const cache = browserCache(
      dehydratedStates(await RootLayout({ children: null })),
    );

    expect(
      cache.getQueryData(auctionStatusQueryKey(AUCTION_ID)),
    ).toBeUndefined();
  });

  it("the layout renders when the status request fails", async () => {
    auction.fetchAuctionStatus.mockRejectedValue(new Error("refused"));
    const cache = browserCache(
      dehydratedStates(await RootLayout({ children: null })),
    );

    expect(
      cache.getQueryData(auctionStatusQueryKey(AUCTION_ID)),
    ).toBeUndefined();
  });

  it("the auction page hands over no server-fetched auction", async () => {
    // The page is prerendered at build time and useAuction never refetches
    // (staleTime Infinity): a handed-over auction would freeze its prices
    // and orders at build time. The browser fetches it.
    const tree = await AuctionPage();
    const cache = browserCache(dehydratedStates(tree));

    expect(auction.fetchAuction).not.toHaveBeenCalled();
    expect(cache.getQueryData(auctionQueryKey(AUCTION_ID))).toBeUndefined();
  });

  it("the auction page under the layout holds only the status", async () => {
    const layout = dehydratedStates(await RootLayout({ children: null }));
    const page = dehydratedStates(await AuctionPage());
    const cache = browserCache([...layout, ...page]);

    expect(cache.getQueryData(auctionQueryKey(AUCTION_ID))).toBeUndefined();
    expect(cache.getQueryData(auctionStatusQueryKey(AUCTION_ID))).toEqual(
      statusOnly,
    );
  });
});
