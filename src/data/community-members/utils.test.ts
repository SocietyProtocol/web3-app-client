import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import {
  buildWhereClause,
  fetchCommunityMembers,
  MAX_NAME_MATCHES,
  NAME_MATCH_STALE_TIME_MS,
  nameMatchQueryKey,
} from "./utils";
import { CommunityMembersSortOption } from "./types";

const graph = vi.hoisted(() => ({ execute: vi.fn() }));

vi.mock("../../../.graphclient", () => ({
  execute: graph.execute,
  CommunityMembersDocument: "CommunityMembersDocument",
  UsersDocument: "UsersDocument",
}));

/** Child-filter keys (ending in "_") at any depth under value. */
const childFilterKeys = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(childFilterKeys);
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, item]) => [
    ...(key.endsWith("_") ? [key] : []),
    ...childFilterKeys(item),
  ]);
};

describe("buildWhereClause", () => {
  it("filters by community only without a search", () => {
    expect(buildWhereClause("116", "")).toEqual({ community_: { id: "116" } });
  });

  it("searches the user's own fields only, one child filter deep", () => {
    const where = buildWhereClause("116", "Alice", ["0xa1", "0xa2"]);
    expect(where).toEqual({
      community_: { id: "116" },
      user_: {
        or: [
          { name_contains_nocase: "Alice" },
          { id: "alice" },
          { id_in: ["0xa1", "0xa2"] },
        ],
      },
    });
    expect(childFilterKeys(where.user_)).toEqual([]);
    expect(JSON.stringify(where)).not.toContain("metadata_");
  });

  it("leaves out id_in when no profile name matched", () => {
    const where = buildWhereClause("116", "0xAbC");
    expect(where.user_).toEqual({
      or: [{ name_contains_nocase: "0xAbC" }, { id: "0xabc" }],
    });
  });
});

describe("fetchCommunityMembers", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    graph.execute.mockReset();
    queryClient = new QueryClient();
  });

  it("looks up profile-name matches with a single-level Users filter first", async () => {
    graph.execute
      .mockResolvedValueOnce({ data: { users: [{ id: "0xa1" }] } })
      .mockResolvedValueOnce({ data: { communityMemberships: [] } });

    await fetchCommunityMembers(
      {
        communityId: "116",
        searchText: "  alice   b ",
        orderBy: CommunityMembersSortOption.Newest,
        pageSize: 11,
        skip: 0,
      },
      queryClient,
    );

    expect(graph.execute).toHaveBeenCalledTimes(2);
    const [usersDocument, usersVariables] = graph.execute.mock.calls[0];
    expect(usersDocument).toBe("UsersDocument");
    expect(usersVariables).toEqual({
      first: MAX_NAME_MATCHES,
      skip: 0,
      orderBy: "profile__createdAt",
      orderDirection: "asc",
      where: {
        communities_contains: ["116"],
        metadata_: { name_contains_nocase: "alice b" },
      },
    });

    const [membersDocument, membersVariables] = graph.execute.mock.calls[1];
    expect(membersDocument).toBe("CommunityMembersDocument");
    expect(membersVariables.where).toEqual({
      community_: { id: "116" },
      user_: {
        or: [
          { name_contains_nocase: "alice b" },
          { id: "alice b" },
          { id_in: ["0xa1"] },
        ],
      },
    });
    expect(childFilterKeys(membersVariables.where.user_)).toEqual([]);
  });

  it("sends only the community filter without a search", async () => {
    graph.execute.mockResolvedValueOnce({ data: { communityMemberships: [] } });

    await fetchCommunityMembers({ communityId: "116" }, queryClient);

    expect(graph.execute).toHaveBeenCalledTimes(1);
    expect(graph.execute.mock.calls[0][1].where).toEqual({
      community_: { id: "116" },
    });
  });

  /** Answers Users and CommunityMembers requests by document. */
  const answerByDocument = (matchedIds: string[] = ["0xa1"]) =>
    graph.execute.mockImplementation(async (document: string) =>
      document === "UsersDocument"
        ? { data: { users: matchedIds.map((id) => ({ id })) } }
        : { data: { communityMemberships: [] } },
    );

  const usersCalls = () =>
    graph.execute.mock.calls.filter(
      ([document]) => document === "UsersDocument",
    );
  const membersCalls = () =>
    graph.execute.mock.calls.filter(
      ([document]) => document === "CommunityMembersDocument",
    );

  it("looks up name matches once for every page and sort of one search", async () => {
    answerByDocument();
    const sorts = [
      CommunityMembersSortOption.Newest,
      CommunityMembersSortOption.Oldest,
      CommunityMembersSortOption.Name,
    ];

    for (const orderBy of sorts) {
      for (const skip of [0, 10, 20]) {
        await fetchCommunityMembers(
          { communityId: "116", searchText: "alice", orderBy, skip },
          queryClient,
        );
      }
    }

    expect(usersCalls()).toHaveLength(1);
    expect(membersCalls()).toHaveLength(9);
    for (const [, variables] of membersCalls()) {
      expect(variables.where.user_.or).toContainEqual({ id_in: ["0xa1"] });
    }
    expect(queryClient.getQueryData(nameMatchQueryKey("116", "alice"))).toEqual(
      ["0xa1"],
    );
  });

  it("shares one lookup between concurrent pages", async () => {
    answerByDocument();

    await Promise.all(
      [0, 10, 20].map((skip) =>
        fetchCommunityMembers(
          { communityId: "116", searchText: "alice", skip },
          queryClient,
        ),
      ),
    );

    expect(usersCalls()).toHaveLength(1);
    expect(membersCalls()).toHaveLength(3);
  });

  it("keys the lookup on the community and normalized search text", async () => {
    answerByDocument();

    await fetchCommunityMembers(
      { communityId: "116", searchText: "alice" },
      queryClient,
    );
    await fetchCommunityMembers(
      { communityId: "116", searchText: "  alice " },
      queryClient,
    );
    expect(usersCalls()).toHaveLength(1);

    await fetchCommunityMembers(
      { communityId: "116", searchText: "bob" },
      queryClient,
    );
    await fetchCommunityMembers(
      { communityId: "117", searchText: "alice" },
      queryClient,
    );
    expect(usersCalls()).toHaveLength(3);
    expect(usersCalls().map(([, variables]) => variables.where)).toEqual([
      {
        communities_contains: ["116"],
        metadata_: { name_contains_nocase: "alice" },
      },
      {
        communities_contains: ["116"],
        metadata_: { name_contains_nocase: "bob" },
      },
      {
        communities_contains: ["117"],
        metadata_: { name_contains_nocase: "alice" },
      },
    ]);
  });

  it("looks up again once the cached matches are stale", async () => {
    vi.useFakeTimers();
    try {
      answerByDocument();
      const search = { communityId: "116", searchText: "alice" };

      await fetchCommunityMembers(search, queryClient);
      vi.advanceTimersByTime(NAME_MATCH_STALE_TIME_MS - 1);
      await fetchCommunityMembers(search, queryClient);
      expect(usersCalls()).toHaveLength(1);

      vi.advanceTimersByTime(2);
      await fetchCommunityMembers(search, queryClient);
      expect(usersCalls()).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("looks up again after the member lists are invalidated", async () => {
    answerByDocument();
    const search = { communityId: "116", searchText: "alice" };

    await fetchCommunityMembers(search, queryClient);
    // What a badge mint, burn or ownership transfer invalidates.
    await queryClient.invalidateQueries({ queryKey: ["community-members"] });
    await fetchCommunityMembers(search, queryClient);

    expect(usersCalls()).toHaveLength(2);
  });

  it("does not cache a failed lookup", async () => {
    graph.execute
      .mockResolvedValueOnce({ data: undefined, errors: [{ message: "x" }] })
      .mockImplementation(async (document: string) =>
        document === "UsersDocument"
          ? { data: { users: [{ id: "0xa1" }] } }
          : { data: { communityMemberships: [] } },
      );
    const search = { communityId: "116", searchText: "alice" };

    await expect(fetchCommunityMembers(search, queryClient)).rejects.toThrow();
    await fetchCommunityMembers(search, queryClient);

    expect(usersCalls()).toHaveLength(2);
    expect(membersCalls()).toHaveLength(1);
  });
});
