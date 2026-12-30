import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  HydrationBoundary,
  QueryClient,
  QueryObserver,
  hydrate,
  type DehydratedState,
} from "@tanstack/react-query";
import { isValidElement, type ReactElement } from "react";
import { communityQueryKey } from "@/data/communities/communityQuery";

const graph = vi.hoisted(() => ({ fetchCommunity: vi.fn() }));

vi.mock("@/data/communities/utils", () => ({
  fetchCommunity: graph.fetchCommunity,
}));
vi.mock("@/components/Page/Page", () => ({ Page: () => null }));
vi.mock(
  "@/components/Communities/CommunityDetails/CommunityDetailsPage",
  () => ({ CommunityDetailsPage: () => null }),
);
vi.mock("@mui/material", () => ({ Box: () => null }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

import CommunityPage from "./page";

const COMMUNITY = { community: { id: "89", name: "Builders Guild" } };

const render = (id: string) =>
  CommunityPage({ params: Promise.resolve({ id }) });

describe("the community page", () => {
  // In braces: a function returned from beforeEach runs as its teardown.
  beforeEach(() => {
    graph.fetchCommunity.mockReset();
  });

  it("hands the community it fetched to the browser, so the browser does not fetch it again", async () => {
    graph.fetchCommunity.mockResolvedValue(COMMUNITY);

    const page = (await render("89")) as ReactElement<{
      state: DehydratedState;
    }>;

    expect(graph.fetchCommunity).toHaveBeenCalledTimes(1);
    expect(isValidElement(page)).toBe(true);
    expect(page.type).toBe(HydrationBoundary);

    const browser = new QueryClient({
      defaultOptions: { queries: { staleTime: 60 * 1000 } },
    });
    hydrate(browser, page.props.state);
    expect(browser.getQueryData(communityQueryKey("89"))).toEqual(COMMUNITY);

    const browserFetch = vi.fn();
    const observer = new QueryObserver(browser, {
      queryKey: communityQueryKey("89"),
      queryFn: browserFetch,
    });
    const unsubscribe = observer.subscribe(() => {});
    unsubscribe();
    expect(browserFetch).not.toHaveBeenCalled();
  });

  it("answers not found for a community the subgraph does not have", async () => {
    graph.fetchCommunity.mockResolvedValue({ community: null });
    await expect(render("404")).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("does not say that the community does not exist when the gateway fails", async () => {
    graph.fetchCommunity.mockRejectedValue(new Error("gateway down"));
    await expect(render("89")).rejects.toThrow("gateway down");
  });
});
