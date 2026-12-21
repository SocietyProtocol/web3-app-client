import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccountRole, ALL_ACCOUNT_ROLES } from "../accounts/types";
import {
  buildWhereClause,
  fetchExistingUserIds,
  fetchUsers,
  isUnfilteredAccountRoles,
  MAX_ID_IN,
} from "./utils";

const graph = vi.hoisted(() => ({ execute: vi.fn() }));

vi.mock("../../../.graphclient", () => ({
  execute: graph.execute,
  UsersDocument: "UsersDocument",
}));

describe("buildWhereClause", () => {
  it("omits role filters when all roles are selected", () => {
    const where = buildWhereClause({
      roles: ALL_ACCOUNT_ROLES,
      includeUnregistered: false,
    });
    expect(where.and).toEqual([{ profile_not: null }]);
  });

  it("omits role filters when the role list is empty", () => {
    const where = buildWhereClause({
      roles: [],
      includeUnregistered: false,
    });
    expect(where.and).toEqual([{ profile_not: null }]);
  });

  it("filters governors by protocolRoles_contains", () => {
    const where = buildWhereClause({
      roles: [AccountRole.Governors],
      includeUnregistered: false,
    });
    expect(where.and).toEqual([
      { profile_not: null },
      { protocolRoles_contains: ["GOVERNOR"] },
    ]);
  });

  it("filters basic accounts by protocolRoleCount 0", () => {
    const where = buildWhereClause({
      roles: [AccountRole.Basic],
      includeUnregistered: false,
    });
    expect(where.and).toEqual([
      { profile_not: null },
      { protocolRoleCount: 0 },
    ]);
  });

  it("ORs governor and basic filters", () => {
    const where = buildWhereClause({
      roles: [AccountRole.Governors, AccountRole.Basic],
      includeUnregistered: false,
    });
    expect(where.and).toEqual([
      { profile_not: null },
      {
        or: [
          { protocolRoles_contains: ["GOVERNOR"] },
          { protocolRoleCount: 0 },
        ],
      },
    ]);
  });

  it("still ANDs search with role filters", () => {
    const where = buildWhereClause({
      searchText: "zed",
      roles: [AccountRole.Advisors],
      includeUnregistered: false,
    });
    expect(where.and?.[0]).toEqual({
      or: [
        { name_contains_nocase: "zed" },
        { metadata_: { name_contains_nocase: "zed" } },
        { id: "zed" },
      ],
    });
    expect(where.and?.[2]).toEqual({
      protocolRoles_contains: ["ADVISOR"],
    });
  });
});

describe("fetchUsers", () => {
  beforeEach(() => {
    graph.execute.mockReset();
  });

  it("queries Users directly with pagination and filters", async () => {
    graph.execute.mockResolvedValueOnce({ data: { users: [] } });

    await fetchUsers({ pageSize: 10, skip: 20 });

    expect(graph.execute).toHaveBeenCalledTimes(1);
    const [, variables] = graph.execute.mock.calls[0];
    expect(variables).toMatchObject({ first: 10, skip: 20 });
    expect(variables.where.and).toEqual([{ profile_not: null }]);
  });
});

describe("fetchExistingUserIds", () => {
  beforeEach(() => {
    graph.execute.mockReset();
  });

  const address = (index: number) =>
    `0x${index.toString(16).padStart(40, "0")}`;

  it("asks for every address in one Users request and returns the ones found", async () => {
    graph.execute.mockResolvedValueOnce({
      data: { users: [{ id: address(2) }, { id: address(5) }] },
    });
    const addresses = [1, 2, 3, 4, 5].map((index) =>
      address(index).toUpperCase().replace("0X", "0x"),
    );

    const found = await fetchExistingUserIds(addresses);

    expect(graph.execute).toHaveBeenCalledTimes(1);
    expect(graph.execute).toHaveBeenCalledWith("UsersDocument", {
      first: 5,
      skip: 0,
      orderBy: "name",
      orderDirection: "asc",
      where: { id_in: [1, 2, 3, 4, 5].map(address) },
    });
    expect(found.sort()).toEqual([address(2), address(5)]);
  });

  it("does not filter on a profile, so a User without one still counts", async () => {
    graph.execute.mockResolvedValueOnce({ data: { users: [] } });

    await fetchExistingUserIds([address(1)]);

    const [, variables] = graph.execute.mock.calls[0];
    expect(variables.where).toEqual({ id_in: [address(1)] });
    expect(variables.orderBy).not.toBe("profile__createdAt");
  });

  it("sends duplicates once and more than MAX_ID_IN addresses in chunks", async () => {
    graph.execute.mockResolvedValue({ data: { users: [] } });
    const many = Array.from({ length: MAX_ID_IN + 1 }, (_, index) =>
      address(index + 1),
    );

    await fetchExistingUserIds([...many, many[0].toUpperCase().replace("0X", "0x")]);

    expect(
      graph.execute.mock.calls.map(([, variables]) => variables.where.id_in.length),
    ).toEqual([MAX_ID_IN, 1]);
  });

  it("sends nothing for an empty list", async () => {
    expect(await fetchExistingUserIds([])).toEqual([]);
    expect(graph.execute).not.toHaveBeenCalled();
  });
});

describe("isUnfilteredAccountRoles", () => {
  it("treats the full role set as unfiltered", () => {
    expect(isUnfilteredAccountRoles(ALL_ACCOUNT_ROLES)).toBe(true);
  });
});
