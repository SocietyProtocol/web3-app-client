import { describe, expect, it, vi } from "vitest";

vi.mock("../../../.graphclient", () => ({
  BadgeDetailsDocument: {},
  BadgesDocument: {},
  CommunitiesDocument: {},
  CommunityDocument: {},
  execute: vi.fn(),
}));

import { buildWhereClause, mergeOptions } from "./utils";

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
