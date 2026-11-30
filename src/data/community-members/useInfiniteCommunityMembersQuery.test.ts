import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InfiniteQueryObserver, QueryClient } from "@tanstack/react-query";
import { infiniteCommunityMembersQueryOptions } from "./useInfiniteCommunityMembersQuery";
import { ROWS_PER_PAGE } from "./consts";
import { CommunityMembersSortOption } from "./types";

const graph = vi.hoisted(() => ({ execute: vi.fn() }));

vi.mock("../../../.graphclient", () => ({
  execute: graph.execute,
  CommunityMembersDocument: "CommunityMembersDocument",
  UsersDocument: "UsersDocument",
}));

const documents = () => graph.execute.mock.calls.map(([document]) => document);
const count = (document: string) =>
  documents().filter((name) => name === document).length;

describe("infiniteCommunityMembersQueryOptions", () => {
  let queryClient: QueryClient;
  const unsubscribes: (() => void)[] = [];

  /** Subscribes like a mounted list and waits for its first page. */
  const mountList = async (sort: CommunityMembersSortOption) => {
    const observer = new InfiniteQueryObserver(
      queryClient,
      infiniteCommunityMembersQueryOptions(queryClient, {
        communityId: "116",
        searchText: "alice",
        orderBy: sort,
      }),
    );
    unsubscribes.push(observer.subscribe(() => {}));
    await vi.waitFor(() =>
      expect(observer.getCurrentResult().isSuccess).toBe(true),
    );
    return observer;
  };

  beforeEach(() => {
    graph.execute.mockReset();
    // Every page is full, so there is always a next page.
    graph.execute.mockImplementation(async (document: string) =>
      document === "UsersDocument"
        ? { data: { users: [{ id: "0xa1" }] } }
        : {
            data: {
              communityMemberships: Array.from(
                { length: ROWS_PER_PAGE + 1 },
                (_, i) => ({ id: `m${i}` }),
              ),
            },
          },
    );
    queryClient = new QueryClient();
  });

  afterEach(() => {
    unsubscribes.splice(0).forEach((unsubscribe) => unsubscribe());
    queryClient.clear();
  });

  it("sends the name-match lookup once for a search and its further pages", async () => {
    const list = await mountList(CommunityMembersSortOption.Newest);
    expect(documents()).toEqual(["UsersDocument", "CommunityMembersDocument"]);

    for (let page = 0; page < 3; page++) await list.fetchNextPage();

    // Was 8 requests, 4 of them the same Users lookup.
    expect(count("UsersDocument")).toBe(1);
    expect(count("CommunityMembersDocument")).toBe(4);
    expect(
      graph.execute.mock.calls
        .filter(([document]) => document === "CommunityMembersDocument")
        .map(([, variables]) => variables.skip),
    ).toEqual([0, 10, 20, 30]);
  });

  it("does not repeat the lookup when the sort changes during a search", async () => {
    await mountList(CommunityMembersSortOption.Newest);
    await mountList(CommunityMembersSortOption.Name);
    await mountList(CommunityMembersSortOption.Oldest);

    expect(count("UsersDocument")).toBe(1);
    expect(count("CommunityMembersDocument")).toBe(3);
  });

  it("refetches only the member pages", async () => {
    const list = await mountList(CommunityMembersSortOption.Newest);
    await list.fetchNextPage();
    graph.execute.mockClear();

    await list.refetch();

    expect(documents()).toEqual([
      "CommunityMembersDocument",
      "CommunityMembersDocument",
    ]);
  });
});
