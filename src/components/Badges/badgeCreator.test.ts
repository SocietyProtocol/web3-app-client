import { describe, expect, it } from "vitest";
import { badgeCreatorTag } from "./badgeCreator";

const CREATOR = "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01";

describe("badgeCreatorTag", () => {
  it("shows the creator the Badge query brings, without a User lookup", () => {
    expect(
      badgeCreatorTag({
        creatorAddress: CREATOR,
        createdBy: {
          id: CREATOR.toLowerCase(),
          name: "Ada",
          bio: "Makes badges",
          imageUrl: "ipfs://bafycreator",
        },
      }),
    ).toEqual({
      id: CREATOR.toLowerCase(),
      name: "Ada",
      bio: "Makes badges",
      imageUrl: "ipfs://bafycreator",
    });
  });

  it("gives null for a creator without an image, so the avatar sends no User request", () => {
    const tag = badgeCreatorTag({
      creatorAddress: CREATOR,
      createdBy: { id: CREATOR.toLowerCase(), name: "Ada", bio: null, imageUrl: null },
    });
    expect(tag?.imageUrl).toBeNull();
    expect(tag?.bio).toBeUndefined();
  });

  it("falls back to the short address for a creator without a name", () => {
    expect(
      badgeCreatorTag({ createdBy: { id: CREATOR.toLowerCase(), name: null } })?.name,
    ).toBe("0xabcd...cdef01");
  });

  it("uses creatorAddress when createdBy is missing", () => {
    expect(badgeCreatorTag({ creatorAddress: CREATOR })).toMatchObject({
      id: CREATOR.toLowerCase(),
      imageUrl: null,
    });
  });

  it("gives nothing while the badge is loading or has no creator", () => {
    expect(badgeCreatorTag(undefined)).toBeUndefined();
    expect(badgeCreatorTag({ creatorAddress: "" })).toBeUndefined();
  });
});
