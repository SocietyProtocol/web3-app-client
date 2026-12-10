import { describe, expect, it } from "vitest";
import { mergeProfileBadges, sumAmounts } from "./profileBadges";

const b = (id: string) => ({ id, name: `Badge ${id}` });
const none = new Map<string, bigint>();

describe("mergeProfileBadges", () => {
  it("adds the wallet's badges after the profile's own, once each", () => {
    const merged = mergeProfileBadges(
      [b("1"), b("2")],
      [b("2"), b("69"), b("70")],
      [],
      { own: none, wallet: none },
    );
    expect(merged.badges.map((x) => x.id)).toEqual(["1", "2", "69", "70"]);
    expect([...merged.onWalletOnly]).toEqual(["69", "70"]);
  });

  it("shows a hooked badge (VIP) only when either address holds it on chain", () => {
    const merged = mergeProfileBadges([b("1")], [], [b("14"), b("15"), b("16")], {
      own: new Map([["16", BigInt(0)]]),
      wallet: new Map([
        ["14", BigInt(0)],
        ["15", BigInt(1)],
      ]),
    });
    expect(merged.badges.map((x) => x.id)).toEqual(["1", "15"]);
    expect(merged.onWalletOnly.has("15")).toBe(true);
  });

  it("counts a hooked badge on the profile's own address as its own", () => {
    const merged = mergeProfileBadges([], [], [b("14")], {
      own: new Map([["14", BigInt(1)]]),
      wallet: none,
    });
    expect(merged.badges.map((x) => x.id)).toEqual(["14"]);
    expect(merged.onWalletOnly.size).toBe(0);
  });

  it("is just the profile's badges when there is no wallet", () => {
    const merged = mergeProfileBadges([b("1")], [], [], { own: none, wallet: none });
    expect(merged.badges.map((x) => x.id)).toEqual(["1"]);
    expect(merged.onWalletOnly.size).toBe(0);
  });
});

describe("sumAmounts", () => {
  it("adds per badge and keeps badges known on one side", () => {
    const sum = sumAmounts(
      new Map([
        ["1", BigInt(1)],
        ["2", BigInt(2)],
      ]),
      new Map([
        ["2", BigInt(3)],
        ["3", BigInt(1)],
      ]),
    );
    expect([...sum]).toEqual([
      ["1", BigInt(1)],
      ["2", BigInt(5)],
      ["3", BigInt(1)],
    ]);
  });
});
