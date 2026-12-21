// Unit tests of the gateway checks the subgraph fake applies (policy.mjs).
// They run with vitest (`yarn test`), not with Playwright.
import { describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { PERSISTED_GRAPH_DOCUMENTS } from "@/lib/persisted-graphql.generated";
import { BadgeCategory, BadgeSortOption } from "@/data/badges/types";
import { fetchBadges } from "@/data/badges/utils";
import { CommunitySortOption, CommunityTier } from "@/data/communities/types";
import { fetchCommunities } from "@/data/communities/utils";
import { CommunityMembersSortOption } from "@/data/community-members/types";
import { MAX_NAME_MATCHES, fetchCommunityMembers } from "@/data/community-members/utils";
import { MAX_ID_IN, fetchExistingUserIds, fetchUsers } from "@/data/users/utils";
import { HOOKED_BADGES_WHERE } from "@/data/users/profileBadges";
import { GATEWAY_SOURCE, PERSISTED_DOCUMENTS, gatewayRefusal } from "./policy.mjs";

const graph = vi.hoisted(() => ({ execute: vi.fn() }));

vi.mock("../../../../.graphclient", () => ({
  execute: graph.execute,
  BadgesDocument: "BadgesDocument",
  CommunitiesDocument: "CommunitiesDocument",
  CommunityMembersDocument: "CommunityMembersDocument",
  UsersDocument: "UsersDocument",
}));

/**
 * The body the app's server sends for one persisted query, as it arrives:
 * through JSON, which drops the variables and fields that are undefined.
 */
const body = (operationName, variables) =>
  JSON.parse(JSON.stringify({ query: PERSISTED_GRAPH_DOCUMENTS.get(operationName), operationName, variables }));

/** What the gateway answers: undefined when it passes the request on. */
const answer = (operationName, variables) => {
  const refusal = gatewayRefusal(body(operationName, variables));
  return refusal && { status: refusal.status, message: refusal.message };
};

const LIMITS = { status: 400, message: "GraphQL variables exceed operation limits" };
const address = (index) => `0x${index.toString(16).padStart(40, "0")}`;

/** The variables of every query the app sends for `fetch`, in order. */
async function variablesOf(fetch, data = {}) {
  graph.execute.mockReset();
  graph.execute.mockResolvedValue({ data: { badges: [], communities: [], communityMemberships: [], users: [], ...data } });
  await fetch();
  return graph.execute.mock.calls.map((call) => call[1]);
}

describe("the gateway snapshot", () => {
  it("records where it comes from", () => {
    expect(GATEWAY_SOURCE).toMatchObject({
      repository: "web3-app-subgraph",
      path: "infra/query-gateway/generated/registry.js",
      commit: expect.stringMatching(/^[0-9a-f]{40}$/),
    });
  });

  it("has exactly the app's persisted documents, word for word", () => {
    // A query changed under src/queries needs the gateway's registry changed
    // with it, or every request for it is refused on staging and production.
    expect(Object.keys(PERSISTED_DOCUMENTS).sort()).toEqual([...PERSISTED_GRAPH_DOCUMENTS.keys()].sort());
    for (const [name, document] of PERSISTED_GRAPH_DOCUMENTS) {
      expect(PERSISTED_DOCUMENTS[name].query, name).toBe(document);
      expect(answer(name, undefined)?.message, name).not.toBe("GraphQL document is not an approved persisted query");
    }
  });
});

describe("the gateway checks, as the gateway's own tests have them", () => {
  it("passes the filters the gateway's tests accept", () => {
    const page = { first: 5, skip: 0, orderDirection: "desc" };
    const ids = Array.from({ length: 35 }, (_, index) => address(index + 1));
    expect(answer("Status", {})).toBeUndefined();
    expect(answer("Status", undefined)).toBeUndefined();
    expect(
      answer("Users", {
        ...page,
        orderBy: "profile__createdAt",
        where: { and: [{ profile_not: null }, { protocolRoles_contains: ["GOVERNOR"] }] },
      }),
    ).toBeUndefined();
    expect(answer("Users", { ...page, first: 1000, orderBy: "profile__createdAt", where: { id_in: ids, profile_not: null } })).toBeUndefined();
    expect(
      answer("Badges", {
        first: 100,
        skip: 0,
        orderBy: "id",
        orderDirection: "asc",
        where: { and: [{ hookAddress_not: "0x" }, { hookAddress_not: "0x0000000000000000000000000000000000000000" }] },
      }),
    ).toBeUndefined();
    expect(answer("Badges", { first: 100, skip: 0, orderBy: "id", orderDirection: "asc", where: { id_in: ["14", "15", "16"] } })).toEqual(
      LIMITS,
    );
  });

  it("refuses the removed smart-account filters", () => {
    const page = { first: 5, skip: 0, orderDirection: "desc" };
    const ids = Array.from({ length: 35 }, (_, index) => address(index + 1));
    const owners = [address(100), address(101)];
    expect(answer("Users", { ...page, orderBy: "profile__createdAt", where: { and: [{ profile_not: null }, { id_not_in: ids }] } })).toEqual(LIMITS);
    expect(answer("Badges", { ...page, orderBy: "createdAt", where: { and: [{ managers_: { id_in: owners } }] } })).toEqual(LIMITS);
    expect(answer("Communities", { ...page, orderBy: "createdAt", where: { and: [{ manager_: { id_in: owners } }] } })).toEqual(LIMITS);
  });

  it("refuses what the gateway's tests refuse", () => {
    let nested = { id: "1" };
    for (let index = 0; index <= 3; index += 1) nested = { and: [nested] };
    const list = { skip: 0, orderBy: "id", orderDirection: "desc" };
    expect(answer("Badges", { ...list, first: 1_001 })).toEqual(LIMITS);
    expect(answer("Badges", { ...list, first: 100, where: { name_contains_nocase: "x".repeat(257) } })).toEqual(LIMITS);
    expect(answer("Badges", { ...list, first: 100, where: { or: Array.from({ length: 33 }, () => ({ id: "1" })) } })).toEqual(LIMITS);
    expect(answer("Badges", { ...list, first: 100, where: nested })).toEqual(LIMITS);
    expect(answer("Status", { notDeclared: true })).toEqual({ status: 400, message: "Undeclared GraphQL variable" });
    expect(answer("Status", [])).toEqual(LIMITS);
  });

  it("refuses a filter key outside the operation's allowedKeys, and an enum value it does not list", () => {
    const page = { first: 5, skip: 0, orderDirection: "asc" };
    expect(answer("Users", { ...page, orderBy: "name", where: { bio_contains: "x" } })).toEqual(LIMITS);
    expect(answer("Users", { ...page, orderBy: "id" })).toEqual(LIMITS);
    expect(answer("Users", { ...page, orderBy: "name" })).toBeUndefined();
  });

  it("refuses a document that is not persisted, or sent under another name", () => {
    const status = PERSISTED_GRAPH_DOCUMENTS.get("Status");
    const notPersisted = { status: 400, message: "GraphQL document is not an approved persisted query" };
    const refusal = (parsed) => {
      const found = gatewayRefusal(parsed);
      return found && { status: found.status, message: found.message };
    };
    expect(refusal({ query: status.replace("query Status", "query Other") })).toEqual(notPersisted);
    expect(refusal({ query: "{ _meta { block { number } } }" })).toEqual({ status: 400, message: "Only named queries are allowed" });
    expect(refusal({ query: status, operationName: "Users" })).toEqual({ status: 400, message: "Operation name does not match the query" });
    expect(refusal({ query: status, extensions: {} })).toEqual({ status: 400, message: "Unsupported GraphQL request field" });
  });
});

describe("the app's own filters", () => {
  it("the accounts directory search passes", async () => {
    const sent = await variablesOf(() => fetchUsers({ searchText: "ada lovelace" }));
    expect(JSON.stringify(sent.at(-1).where)).toContain("metadata_");
    for (const variables of sent) expect(answer("Users", variables)).toBeUndefined();
  });

  it("the Users id_in chunk is as long as the gateway allows, and no longer", () => {
    const lookup = (length) => ({
      first: MAX_ID_IN,
      skip: 0,
      orderBy: "profile__createdAt",
      orderDirection: "asc",
      where: { id_in: Array.from({ length }, (_, index) => address(index + 1)), profile_not: null },
    });
    expect(answer("Users", lookup(MAX_ID_IN))).toBeUndefined();
    expect(answer("Users", lookup(MAX_ID_IN + 1))).toEqual(LIMITS);
  });

  it("batched Users id_in lookup passes", async () => {
    const sent = await variablesOf(() => fetchExistingUserIds([1, 2, 3, 4, 5].map(address)));
    expect(sent).toHaveLength(1);
    expect(answer("Users", sent[0])).toBeUndefined();
  });

  it("the badges list with a search, every filter and every sort passes", async () => {
    for (const orderBy of Object.values(BadgeSortOption)) {
      const sent = await variablesOf(() =>
        fetchBadges({
          searchText: "ada",
          creatorAddress: address(3),
          managerAddress: address(1),
          holderAddress: address(4),
          categories: Object.values(BadgeCategory),
          orderBy,
          skip: 0,
        }),
      );
      for (const variables of sent) expect(answer("Badges", variables), orderBy).toBeUndefined();
    }
  });

  it("the dynamic hooked-badge discovery query passes", () => {
    expect(
      answer("Badges", {
        first: 100,
        skip: 0,
        orderBy: "id",
        orderDirection: "asc",
        where: HOOKED_BADGES_WHERE,
      }),
    ).toBeUndefined();
  });

  it("the communities list with a search, the tier filters and every sort passes", async () => {
    const tierSelections = [[CommunityTier.Gold], [CommunityTier.Gold, CommunityTier.Unaffiliated], Object.values(CommunityTier)];
    for (const [orderBy, tiers] of Object.values(CommunitySortOption).flatMap((sort) =>
      tierSelections.map((selection) => [sort, selection]),
    )) {
      const sent = await variablesOf(() =>
        fetchCommunities({
          searchText: "guild",
          managerAddress: address(1),
          memberAddress: address(3),
          tiers,
          orderBy,
          skip: 0,
        }),
      );
      for (const variables of sent) expect(answer("Communities", variables), orderBy).toBeUndefined();
    }
  });

  it("the members tab without a search passes", async () => {
    const [variables] = await variablesOf(() =>
      fetchCommunityMembers({ communityId: "116", orderBy: CommunityMembersSortOption.Name }, new QueryClient()),
    );
    expect(answer("CommunityMembers", variables)).toBeUndefined();
  });

  // The search is two queries: the community's members whose profile name
  // matches (Users, communities_contains + metadata_), then the memberships
  // with `user_: { or: [name, address, id_in: <those ids>] }`.
  it("the members tab search passes, by name and by address", async () => {
    for (const searchText of ["ada", address(7)]) {
      const [lookup, members] = await variablesOf(() => fetchCommunityMembers({ communityId: "116", searchText }, new QueryClient()));
      expect(lookup.where, searchText).toEqual({ communities_contains: ["116"], metadata_: { name_contains_nocase: searchText } });
      expect(answer("Users", lookup), searchText).toBeUndefined();
      expect(members.where.user_.or, searchText).toHaveLength(2);
      expect(answer("CommunityMembers", members), searchText).toBeUndefined();
    }
  });

  it("the members tab search passes with as many name matches as the lookup returns", async () => {
    const matches = Array.from({ length: MAX_NAME_MATCHES }, (_, index) => ({ id: address(index + 1) }));
    const [lookup, members] = await variablesOf(
      () => fetchCommunityMembers({ communityId: "116", searchText: "ada" }, new QueryClient()),
      { users: matches },
    );
    expect(lookup.first).toBe(MAX_NAME_MATCHES);
    expect(members.where.user_.or.at(-1)).toEqual({ id_in: matches.map((user) => user.id) });
    expect(answer("CommunityMembers", members)).toBeUndefined();
  });

  // The filter the search sent before it looked the names up first: graph-node
  // refuses it (two child-filter levels), and so does the gateway.
  it("the old nested member search filter is refused", () => {
    const old = {
      first: 10,
      skip: 0,
      orderBy: "joinActivity__timestamp",
      orderDirection: "desc",
      where: {
        community_: { id: "116" },
        user_: {
          and: [{ or: [{ name_contains_nocase: "ada" }, { id: "ada" }, { metadata_: { name_contains_nocase: "ada" } }] }],
        },
      },
    };
    expect(answer("CommunityMembers", old)).toEqual(LIMITS);
  });
});
