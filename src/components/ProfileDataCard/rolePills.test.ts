import { describe, expect, it } from "vitest";
import { getRolePills } from "./rolePills";

describe("getRolePills", () => {
  it("returns empty array when protocolRoles is missing or empty", () => {
    expect(getRolePills(undefined)).toEqual([]);
    expect(getRolePills(null)).toEqual([]);
    expect(getRolePills([])).toEqual([]);
  });

  it("maps protocol roles to Figma pill styles and ignores NONE", () => {
    expect(getRolePills(["NONE", "GOVERNOR", "CORE_TEAM", "MODERATOR"])).toEqual([
      {
        role: "GOVERNOR",
        label: "Governor",
        backgroundColor: "#9674c2",
        color: "#e4cfff",
      },
      {
        role: "CORE_TEAM",
        label: "Core Team",
        backgroundColor: "#008c73",
        color: "#2bffd9",
      },
      {
        role: "MODERATOR",
        label: "Moderator",
        backgroundColor: "#7a7a7a",
        color: "#cacaca",
      },
    ]);
  });

  it("deduplicates roles and ignores unknown values", () => {
    expect(
      getRolePills(["GOVERNOR", "GOVERNOR", "UNKNOWN_ROLE"]),
    ).toHaveLength(1);
  });
});
