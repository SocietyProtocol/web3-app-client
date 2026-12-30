import { describe, expect, it, vi } from "vitest";

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }));

vi.mock("../../../.graphclient", () => ({
  BadgeDetailsDocument: {},
  BadgesDocument: {},
  CommunitiesDocument: {},
  CommunityDocument: {},
  execute,
}));

import { buildWhereClause, fetchCommunity, mergeOptions } from "./utils";

const MANAGER = "0x9ba704115f0ed3a431a025ffa0525fdd1d507c3c";

describe("community manager filter", () => {
  it("matches communities managed by the address", () => {
    const options = mergeOptions({ managerAddress: MANAGER.toUpperCase() });
    expect(options.managerAddress).toBe(MANAGER);
    expect(buildWhereClause(options).and).toContainEqual({
      manager_: { id: MANAGER },
    });
  });

  it("falls back to the member filter without a manager", () => {
    expect(buildWhereClause({ memberAddress: MANAGER }).and).toContainEqual({
      members_: { id: MANAGER },
    });
  });
});

describe("fetchCommunity", () => {
  it("answers null for a community that does not exist", async () => {
    execute.mockResolvedValue({ data: { community: null } });
    expect(await fetchCommunity("404")).toEqual({ community: null });
  });

  it("answers null for an id that no community can have, without asking", async () => {
    execute.mockReset();
    for (const id of ["not-a-community", "9".repeat(129)]) {
      expect(await fetchCommunity(id)).toEqual({ community: null });
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("fails when the community is missing because of an error", async () => {
    execute.mockResolvedValue({
      data: { community: null },
      errors: [new Error("Upstream GraphQL error")],
    });
    await expect(fetchCommunity("1")).rejects.toThrow(
      "Community data is unavailable",
    );
  });
});
