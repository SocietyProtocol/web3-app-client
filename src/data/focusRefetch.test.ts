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

// The hooks only build options and hand them to useQuery/useInfiniteQuery.
// Returning the options lets the test drive them through real query-core
// observers without React.
vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-query")>()),
  useQuery: (options: unknown) => options,
  useInfiniteQuery: (options: unknown) => options,
}));

vi.mock("../../.graphclient", () => ({
  UserDocument: { kind: "Document", name: "User" },
  CommunityActivitiesDocument: { kind: "Document", name: "CommunityActivities" },
  execute: executeMock,
}));

vi.mock("./badges/utils", () => ({ fetchBadge: fetchBadgeMock }));
vi.mock("./communities/utils", () => ({ fetchCommunity: fetchCommunityMock }));

import { USER_STALE_TIME_MS, useUserQuery } from "./users/useUserQuery";
import { useBadge } from "./badges/useBadge";
import { useCommunity } from "./communities/useCommunity";
import { useCommunityActivities } from "./communities/useCommunityActivities";

const ADDRESS = "0x1111111111111111111111111111111111111111";

type AnyOptions = Record<string, unknown> & { queryKey: unknown[] };

const useUserOptions = () => useUserQuery(ADDRESS) as unknown as AnyOptions;
const useBadgeOptions = () => useBadge("7") as unknown as AnyOptions;
const useCommunityOptions = () => useCommunity("3") as unknown as AnyOptions;
const useActivitiesOptions = () =>
  useCommunityActivities("3") as unknown as AnyOptions;

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("heavy detail hooks", () => {
  let client: QueryClient;
  let unsubscribes: Array<() => void>;

  beforeEach(() => {
    executeMock.mockReset();
    fetchBadgeMock.mockReset();
    fetchCommunityMock.mockReset();
    executeMock.mockImplementation(async (doc: { name: string }) =>
      doc.name === "User"
        ? { data: { user: { id: ADDRESS } } }
        : { data: { communityActivityEvents: [] } },
    );
    fetchBadgeMock.mockResolvedValue({ id: "7" });
    fetchCommunityMock.mockResolvedValue({ id: "3" });
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.mount();
    unsubscribes = [];
  });

  afterEach(() => {
    unsubscribes.forEach((unsubscribe) => unsubscribe());
    client.unmount();
    client.clear();
    focusManager.setFocused(undefined);
  });

  it("turn off refetch on window focus", () => {
    for (const options of [
      useUserOptions(),
      useBadgeOptions(),
      useCommunityOptions(),
      useActivitiesOptions(),
    ]) {
      expect(options.refetchOnWindowFocus).toBe(false);
    }
  });

  it("keep the User document fresh for five minutes", () => {
    expect(USER_STALE_TIME_MS).toBe(5 * 60 * 1000);
    expect(useUserOptions().staleTime).toBe(USER_STALE_TIME_MS);
  });

  const cases: Array<{
    name: string;
    options: () => AnyOptions;
    calls: () => number;
    invalidateKey: unknown[];
    infinite?: boolean;
  }> = [
    {
      name: "useUserQuery",
      options: useUserOptions,
      calls: () => executeMock.mock.calls.length,
      // Mint, transfer and burn invalidate by the ["user"] prefix.
      invalidateKey: ["user"],
    },
    {
      name: "useBadge",
      options: useBadgeOptions,
      calls: () => fetchBadgeMock.mock.calls.length,
      invalidateKey: ["badge", "7"],
    },
    {
      name: "useCommunity",
      options: useCommunityOptions,
      calls: () => fetchCommunityMock.mock.calls.length,
      // Community creation invalidates by the ["community"] prefix.
      invalidateKey: ["community"],
    },
    {
      name: "useCommunityActivities",
      options: useActivitiesOptions,
      calls: () => executeMock.mock.calls.length,
      invalidateKey: ["communityActivities"],
      infinite: true,
    },
  ];

  for (const { name, options, calls, invalidateKey, infinite } of cases) {
    it(`${name}: a tab focus sends no request, an invalidation still refetches`, async () => {
      const observer = infinite
        ? new InfiniteQueryObserver(client, options() as never)
        : new QueryObserver(client, options() as never);
      unsubscribes.push(observer.subscribe(() => {}));
      await flush();
      expect(calls()).toBe(1);

      // Simulate leaving the tab and coming back after the data went stale.
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(Date.now() + 10 * 60 * 1000);
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      vi.useRealTimers();
      await flush();
      expect(calls()).toBe(1);

      await client.invalidateQueries({ queryKey: invalidateKey });
      expect(calls()).toBe(2);
    });
  }
});
