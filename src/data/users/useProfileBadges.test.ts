import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  focusManager,
  QueryClient,
  QueryObserver,
} from "@tanstack/react-query";
import { zeroAddress } from "viem";
import { TEN_MINUTES_IN_MS } from "@/consts/time";
import { HOOKED_BADGES_WHERE } from "./profileBadges";

const graph = vi.hoisted(() => ({ execute: vi.fn() }));

vi.mock("../../../.graphclient", () => ({
  execute: graph.execute,
  BadgesDocument: "BadgesDocument",
  UserDocument: "UserDocument",
}));

vi.mock("../badges/useBadgeQuantities", () => ({
  useAccountBadgeBalances: vi.fn(() => ({
    balances: new Map<string, bigint>(),
    isLoading: false,
  })),
}));

import {
  fetchHookedBadges,
  HOOKED_BADGES_PAGE_SIZE,
  hookedBadgesQueryOptions,
} from "./useProfileBadges";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("fetchHookedBadges", () => {
  beforeEach(() => {
    graph.execute.mockReset();
  });

  it("queries Badges with hookAddress_not (empty and zero) and never uses id_in", async () => {
    graph.execute.mockResolvedValueOnce({
      data: {
        badges: [
          { id: "14", name: "Bronze VIP", isOfficial: true, isCommunity: false },
          { id: "15", name: "Silver VIP", isOfficial: true, isCommunity: false },
          { id: "16", name: "Gold VIP", isOfficial: true, isCommunity: false },
        ],
      },
    });

    const badges = await fetchHookedBadges();

    expect(graph.execute).toHaveBeenCalledTimes(1);
    const [document, variables] = graph.execute.mock.calls[0];
    expect(document).toBe("BadgesDocument");
    expect(variables).toEqual({
      first: HOOKED_BADGES_PAGE_SIZE,
      skip: 0,
      orderBy: "id",
      orderDirection: "asc",
      where: {
        and: [{ hookAddress_not: "0x" }, { hookAddress_not: zeroAddress }],
      },
    });
    expect(variables.where).toEqual(HOOKED_BADGES_WHERE);
    expect(JSON.stringify(variables)).not.toContain("id_in");
    expect(badges.map((badge) => badge.id)).toEqual(["14", "15", "16"]);
    expect(badges[0]).toMatchObject({
      id: "14",
      name: "Bronze VIP",
      hookAddress: "",
      createdAt: "0",
    });
  });

  it("returns an empty array when the network has no hooked badges", async () => {
    graph.execute.mockResolvedValueOnce({ data: { badges: [] } });

    const badges = await fetchHookedBadges();

    expect(badges).toEqual([]);
  });
});

describe("hookedBadgesQueryOptions", () => {
  let client: QueryClient;
  let unsubscribe: (() => void) | undefined;

  beforeEach(() => {
    graph.execute.mockReset();
    graph.execute.mockResolvedValue({ data: { badges: [] } });
    client = new QueryClient({
      defaultOptions: { queries: { staleTime: 0, retry: false } },
    });
    client.mount();
  });

  afterEach(() => {
    unsubscribe?.();
    unsubscribe = undefined;
    client.unmount();
    client.clear();
    focusManager.setFocused(undefined);
  });

  it("caches for ten minutes and does not refetch on window focus", async () => {
    const options = hookedBadgesQueryOptions();
    expect(options.staleTime).toBe(TEN_MINUTES_IN_MS);
    expect(options.refetchOnWindowFocus).toBe(false);

    const observer = new QueryObserver(client, {
      ...options,
      staleTime: 0,
    });
    unsubscribe = observer.subscribe(() => {});
    await vi.waitFor(() =>
      expect(observer.getCurrentResult().isSuccess).toBe(true),
    );
    expect(graph.execute).toHaveBeenCalledTimes(1);

    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await settle();

    expect(graph.execute).toHaveBeenCalledTimes(1);
  });

  it("does not run when disabled", async () => {
    const observer = new QueryObserver(client, hookedBadgesQueryOptions(false));
    unsubscribe = observer.subscribe(() => {});
    await settle();
    expect(graph.execute).not.toHaveBeenCalled();
  });
});
