import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  HydrationBoundary,
  QueryClient,
  QueryObserver,
  hydrate,
  type DehydratedState,
} from "@tanstack/react-query";
import { isValidElement, type ReactElement } from "react";
import { badgeQueryKey } from "@/data/badges/badgeQuery";

const graph = vi.hoisted(() => ({ fetchBadge: vi.fn() }));

vi.mock("@/data/badges/utils", () => ({ fetchBadge: graph.fetchBadge }));
vi.mock("./BadgePageLayout", () => ({ BadgePageLayout: () => null }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

import BadgePage from "./page";

const BADGE = { badge: { id: "91", name: "Builders", holders: [] } };

const render = (id: string) =>
  BadgePage({
    params: Promise.resolve({ id }),
    searchParams: Promise.resolve({}),
  });

describe("the badge page", () => {
  // In braces: a function returned from beforeEach runs as its teardown.
  beforeEach(() => {
    graph.fetchBadge.mockReset();
  });

  it("hands the badge it fetched to the browser, so the browser does not fetch it again", async () => {
    graph.fetchBadge.mockResolvedValue(BADGE);

    const page = (await render("91")) as ReactElement<{ state: DehydratedState }>;

    expect(graph.fetchBadge).toHaveBeenCalledTimes(1);
    expect(isValidElement(page)).toBe(true);
    expect(page.type).toBe(HydrationBoundary);

    // The browser: the hydrated cache answers useBadge's key, and the
    // query is fresh, so mounting it sends no request.
    const browser = new QueryClient({
      defaultOptions: { queries: { staleTime: 60 * 1000 } },
    });
    hydrate(browser, page.props.state);
    expect(browser.getQueryData(badgeQueryKey("91"))).toEqual(BADGE);

    const browserFetch = vi.fn();
    const observer = new QueryObserver(browser, {
      queryKey: badgeQueryKey("91"),
      queryFn: browserFetch,
    });
    const unsubscribe = observer.subscribe(() => {});
    unsubscribe();
    expect(browserFetch).not.toHaveBeenCalled();
    expect(observer.getCurrentResult().data).toEqual(BADGE);
  });

  it("answers not found for a badge the subgraph does not have", async () => {
    graph.fetchBadge.mockResolvedValue({ badge: null });
    await expect(render("404")).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("answers not found when the subgraph request fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const failure = new Error("gateway down");
    graph.fetchBadge.mockImplementation(async () => {
      throw failure;
    });
    await expect(render("91")).rejects.toThrow("NEXT_NOT_FOUND");
    expect(graph.fetchBadge).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });
});
