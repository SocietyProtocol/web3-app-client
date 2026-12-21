import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  focusManager,
  InfiniteQueryObserver,
  QueryClient,
  QueryObserver,
} from "@tanstack/react-query";

const { executeMock, fetchBadgeMock, fetchCommunityMock } = vi.hoisted(() => ({
  executeMock: vi.fn(),
  fetchBadgeMock: vi.fn(),
  fetchCommunityMock: vi.fn(),
}));

vi.mock("../../.graphclient", () => ({
  execute: executeMock,
  UserDocument: { kind: "Document", name: "User" },
  CommunityActivitiesDocument: {
    kind: "Document",
    name: "CommunityActivities",
  },
}));
vi.mock("./badges/utils", () => ({ fetchBadge: fetchBadgeMock }));
vi.mock("./communities/utils", () => ({ fetchCommunity: fetchCommunityMock }));

import { userQueryOptions } from "./users/useUserQuery";
import { badgeQueryOptions } from "./badges/useBadge";
import { communityQueryOptions } from "./communities/useCommunity";
import { communityActivitiesQueryOptions } from "./communities/useCommunityActivities";

const ADDRESS = "0x1111111111111111111111111111111111111111";

// staleTime 0 makes the cached data stale at once, so the only thing that can
// stop a refetch when the tab regains focus is refetchOnWindowFocus.
const makeClient = () =>
  new QueryClient({
    defaultOptions: { queries: { staleTime: 0, retry: false } },
  });

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const leaveAndReturnToTab = async () => {
  focusManager.setFocused(false);
  focusManager.setFocused(true);
  await settle();
};

describe("graph queries do not refetch when the tab regains focus", () => {
  let client: QueryClient;
  let unsubscribe: (() => void) | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    client = makeClient();
    client.mount();
    executeMock.mockImplementation(async (doc: { name: string }) =>
      doc.name === "User"
        ? { data: { user: { id: ADDRESS } } }
        : { data: { communityActivityEvents: [] } },
    );
    fetchBadgeMock.mockResolvedValue({ id: "1" });
    fetchCommunityMock.mockResolvedValue({ id: "2" });
  });

  afterEach(() => {
    unsubscribe?.();
    unsubscribe = undefined;
    client.unmount();
    client.clear();
    focusManager.setFocused(undefined);
  });

  const observe = async (observer: {
    subscribe: (l: () => void) => () => void;
    getCurrentResult: () => { isSuccess: boolean };
  }) => {
    unsubscribe = observer.subscribe(() => {});
    await vi.waitFor(() =>
      expect(observer.getCurrentResult().isSuccess).toBe(true),
    );
  };

  it("User", async () => {
    await observe(new QueryObserver(client, userQueryOptions(ADDRESS)));
    expect(executeMock).toHaveBeenCalledTimes(1);

    await leaveAndReturnToTab();

    expect(executeMock).toHaveBeenCalledTimes(1);
  });

  it("Badge", async () => {
    await observe(new QueryObserver(client, badgeQueryOptions("1")));
    expect(fetchBadgeMock).toHaveBeenCalledTimes(1);

    await leaveAndReturnToTab();

    expect(fetchBadgeMock).toHaveBeenCalledTimes(1);
  });

  it("Community", async () => {
    await observe(new QueryObserver(client, communityQueryOptions("2")));
    expect(fetchCommunityMock).toHaveBeenCalledTimes(1);

    await leaveAndReturnToTab();

    expect(fetchCommunityMock).toHaveBeenCalledTimes(1);
  });

  it("CommunityActivities", async () => {
    await observe(
      new InfiniteQueryObserver(client, communityActivitiesQueryOptions("2")),
    );
    expect(executeMock).toHaveBeenCalledTimes(1);

    await leaveAndReturnToTab();

    expect(executeMock).toHaveBeenCalledTimes(1);
  });

  it("still refetches when a transaction invalidates the key", async () => {
    await observe(new QueryObserver(client, userQueryOptions(ADDRESS)));

    await client.invalidateQueries({ queryKey: ["user"] });

    expect(executeMock).toHaveBeenCalledTimes(2);
  });
});
