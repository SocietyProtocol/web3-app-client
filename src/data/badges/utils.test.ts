import { describe, expect, it, vi } from "vitest";

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }));

vi.mock("../../../.graphclient", () => ({
  BadgeDocument: {},
  BadgesDocument: {},
  execute,
}));

import { Address } from "viem";
import {
  buildWhereClause,
  createdByAddressText,
  fetchBadge,
  getBadgePermissions,
  mergeOptions,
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
        },
      },
    });

    const result = await fetchBadge("13");
    expect(result.badge?.holders?.[0]?.name).toBe("Ada");
    expect(result.badge?.holders?.[0]?.imageUrl).toBe(
      "data:image/png;base64,abc",
    );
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
