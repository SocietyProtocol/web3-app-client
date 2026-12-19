import { describe, expect, it } from "vitest";
import { zeroAddress } from "viem";
import { HOOKED_BADGES_WHERE, mergeProfileBadges } from "./profileBadges";

const b = (id: string) => ({ id, name: `Badge ${id}` });
const none = new Map<string, bigint>();

describe("HOOKED_BADGES_WHERE", () => {
  it("excludes empty and zero hook addresses without using id_in", () => {
    expect(HOOKED_BADGES_WHERE).toEqual({
      and: [{ hookAddress_not: "0x" }, { hookAddress_not: zeroAddress }],
    });
    expect(HOOKED_BADGES_WHERE).not.toHaveProperty("id_in");
  });
});

describe("mergeProfileBadges", () => {
  it("shows a hooked badge only when the address holds it on chain", () => {
    const merged = mergeProfileBadges(
      [b("1")],
      [b("14"), b("15"), b("16")],
      new Map([
        ["14", BigInt(0)],
        ["15", BigInt(1)],
      ]),
    );
    expect(merged.map((x) => x.id)).toEqual(["1", "15"]);
  });

  it("shows hooked badges even when the profile has no minted badges", () => {
    const merged = mergeProfileBadges(
      [],
      [b("14"), b("15")],
      new Map([["14", BigInt(1)]]),
    );
    expect(merged.map((x) => x.id)).toEqual(["14"]);
  });

  it("does not duplicate a badge already in the profile's own badges", () => {
    const merged = mergeProfileBadges(
      [b("1"), b("14")],
      [b("14"), b("15")],
      new Map([
        ["14", BigInt(1)],
        ["15", BigInt(2)],
      ]),
    );
    expect(merged.map((x) => x.id)).toEqual(["1", "14", "15"]);
  });

  it("is just the profile's badges when there are no hooked badges", () => {
    const merged = mergeProfileBadges([b("1"), b("2")], [], none);
    expect(merged.map((x) => x.id)).toEqual(["1", "2"]);
  });
});
