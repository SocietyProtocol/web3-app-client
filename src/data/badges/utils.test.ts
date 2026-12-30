import { describe, expect, it, vi } from "vitest";

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }));

vi.mock("../../../.graphclient", () => ({
  BadgeDetailsDocument: {},
  BadgesDocument: {},
  execute,
}));

import { Address } from "viem";
import {
  buildWhereClause,
  compareBadgeIds,
  createdByAddressText,
  fetchBadge,
  getBadgePermissions,
  mergeOptions,
  sortBadgesById,
} from "./utils";
import { FullBadgeData } from "./types";

describe("badge query defaults", () => {
  it("starts the required Badges query at skip zero", () => {
    expect(mergeOptions()).toMatchObject({ skip: 0 });
  });

  it("preserves an explicit pagination offset", () => {
    expect(mergeOptions({ skip: 25 })).toMatchObject({ skip: 25 });
  });
});

describe("fetchBadge", () => {
  it("copies holder Metadata onto name and imageUrl", async () => {
    execute.mockResolvedValue({
      data: {
        badge: {
          id: "13",
          holders: [
            {
              id: "0x1",
              name: null,
              bio: null,
              imageUrl: "",
              metadata: {
                name: "Ada",
                bio: "Builder",
                imageUrl: "data:image/png;base64,abc",
              },
            },
          ],
          managers: [],
        },
      },
    });

    const result = await fetchBadge("13");
    expect(result.badge?.holders?.[0]?.name).toBe("Ada");
    expect(result.badge?.holders?.[0]?.imageUrl).toBe(
      "data:image/png;base64,abc",
    );
  });

  it("keeps of up to 1,000 holders and managers only what the pages show", async () => {
    const metadata = { name: "Ada", bio: "Builder", imageUrl: "ipfs://ada" };
    const member = { id: "0x1", name: null, bio: null, imageUrl: null, metadata };
    execute.mockResolvedValue({
      data: { badge: { id: "13", metadata: { description: "A badge" }, holders: [member], managers: [member] } },
    });

    const { badge } = await fetchBadge("13");
    expect(badge?.holders).toEqual([{ id: "0x1", name: "Ada", imageUrl: "ipfs://ada" }]);
    // The bio is in the preview of a manager.
    expect(badge?.managers).toEqual([{ id: "0x1", name: "Ada", imageUrl: "ipfs://ada", bio: "Builder" }]);
    expect(badge?.metadata).toEqual({ description: "A badge" });
  });

  it("returns no badge when there is none", async () => {
    execute.mockResolvedValue({ data: { badge: null } });
    expect(await fetchBadge("404")).toEqual({ badge: null });
  });

  it("returns no badge for an id that no badge can have, without asking", async () => {
    execute.mockReset();
    for (const id of ["not-a-badge", "9".repeat(129)]) {
      expect(await fetchBadge(id)).toEqual({ badge: null });
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("asks for an id as long as the longest there can be", async () => {
    execute.mockReset().mockResolvedValue({ data: { badge: null } });
    await fetchBadge("9".repeat(78));
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("fails when the badge is missing because of an error", async () => {
    execute.mockResolvedValue({
      data: { badge: null },
      errors: [new Error("Upstream GraphQL error")],
    });
    await expect(fetchBadge("13")).rejects.toThrow("Badge data is unavailable");
  });
});

describe("badge manager filter and permissions", () => {
  const address = "0x9ba704115f0ed3a431a025ffa0525fdd1d507c3c";

  it("filters managed badges by manager id", () => {
    const options = mergeOptions({ managerAddress: address.toUpperCase() });
    expect(options.managerAddress).toBe(address);
    expect(buildWhereClause(options).and).toContainEqual({
      managers_: { id: address },
    });
  });

  it("checks permissions for the connected address", () => {
    const badge = {
      minters: [{ holders: [{ id: address.toUpperCase() }] }],
      burners: [{ holders: [{ id: address }] }],
      transferers: [{ holders: [] }],
    } as unknown as FullBadgeData;

    expect(getBadgePermissions(badge, address as Address)).toEqual({
      canMint: true,
      canBurn: true,
      canTransfer: false,
    });
  });
});

describe("createdByAddressText", () => {
  const address = "0x1111111111111111111111111111111111111111" as Address;
  const other = "0x2222222222222222222222222222222222222222" as Address;

  it("keeps every prefix of an address while it is typed key by key", () => {
    for (let i = 0; i < address.length; i++) {
      const typed = address.slice(0, i);
      expect(createdByAddressText(typed, null)).toBe(typed);
    }
    expect(createdByAddressText(address, address)).toBe(address);
  });

  it("keeps the typed case of a whole address stored in lower case", () => {
    const checksummed = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
    expect(
      createdByAddressText(checksummed, checksummed.toLowerCase() as Address),
    ).toBe(checksummed);
  });

  it("keeps a text that is no longer an address after a key is removed", () => {
    expect(createdByAddressText(address.slice(0, -1), null)).toBe(
      address.slice(0, -1),
    );
  });

  it("shows the stored address when it changed from elsewhere", () => {
    expect(createdByAddressText("", address)).toBe(address);
    expect(createdByAddressText("0x12", address)).toBe(address);
    expect(createdByAddressText(other, address)).toBe(address);
    expect(createdByAddressText(address, null)).toBe("");
  });
});

describe("sortBadgesById", () => {
  it("orders multi-digit decimal badge IDs numerically rather than lexicographically", () => {
    // Reproduces mainnet Official badges where lexicographic desc puts #50 before #113/#112.
    const lexicographic = [
      { id: "50", name: "Creative Contest Winner" },
      { id: "28", name: "Moderator" },
      { id: "12", name: "Security Council" },
      { id: "113", name: "Top Critic" },
      { id: "112", name: "Tutor" },
      { id: "11", name: "SP DAO" },
      { id: "9", name: "Single Digit" },
    ];

    expect(sortBadgesById(lexicographic, "desc").map((b) => b.id)).toEqual([
      "113",
      "112",
      "50",
      "28",
      "12",
      "11",
      "9",
    ]);

    expect(sortBadgesById(lexicographic, "asc").map((b) => b.id)).toEqual([
      "9",
      "11",
      "12",
      "28",
      "50",
      "112",
      "113",
    ]);
  });

  it("handles uint256-sized IDs without losing precision and does not mutate input", () => {
    const input = [
      { id: "9007199254740993" },
      { id: "9007199254740992" },
      { id: "100000000000000000000" },
    ];
    const snapshot = [...input];

    expect(sortBadgesById(input, "desc").map((b) => b.id)).toEqual([
      "100000000000000000000",
      "9007199254740993",
      "9007199254740992",
    ]);
    expect(input).toEqual(snapshot);
  });

  it("falls back cleanly for non-numeric IDs", () => {
    expect(compareBadgeIds("abc", "def")).toBeLessThan(0);
    expect(compareBadgeIds("42", "42")).toBe(0);
  });
});
