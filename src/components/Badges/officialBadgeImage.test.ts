import { describe, expect, it } from "vitest";
import {
  DEFAULT_BADGE_FALLBACK,
  getOfficialBadgeArtwork,
  handleBadgeImageError,
  OFFICIAL_BADGE_FALLBACK,
  resolveBadgeImageSrc,
} from "./officialBadgeImage";

const MAINNET_OFFICIAL_BADGES: Array<[string, string]> = [
  ["SP DAO", "/badges/official/dao.webp"],
  ["Security Council", "/badges/official/security-council.webp"],
  ["Governor", "/badges/official/governor.webp"],
  ["Bronze VIP", "/badges/official/vip-b.webp"],
  ["Silver VIP", "/badges/official/vip-s.webp"],
  ["Gold VIP", "/badges/official/vip-g.webp"],
  ["Advisor", "/badges/official/advisor.webp"],
  ["Core Team", "/badges/official/core-team.webp"],
  ["Contributor", "/badges/official/contributor.webp"],
  ["ICO Participant", "/badges/official/ico-participant.webp"],
  ["Moderator", "/badges/official/moderator.webp"],
  ["Creative Contest Winner", "/badges/official/creative-contest-winner.webp"],
  ["Tutor", "/badges/official/tutor.webp"],
  ["Top Critic", "/badges/official/top-critic.webp"],
];

describe("officialBadgeImage", () => {
  it.each(MAINNET_OFFICIAL_BADGES)(
    "maps official badge %s to %s",
    (name, expected) => {
      expect(resolveBadgeImageSrc(null, name, true)).toBe(expected);
      expect(resolveBadgeImageSrc(OFFICIAL_BADGE_FALLBACK, name, true)).toBe(
        expected,
      );
    },
  );

  it("normalizes case and extra whitespace", () => {
    expect(getOfficialBadgeArtwork("  core   team ", true)).toBe(
      "/badges/official/core-team.webp",
    );
  });

  it("never maps non-official badges to official artwork", () => {
    expect(getOfficialBadgeArtwork("Governor", false)).toBeUndefined();
    expect(resolveBadgeImageSrc(null, "Governor", false)).toBe(
      DEFAULT_BADGE_FALLBACK,
    );
  });

  it("keeps the generic SVG fallback for unknown official badges", () => {
    expect(resolveBadgeImageSrc(null, "E2E Plain Official ab12cd", true)).toBe(
      OFFICIAL_BADGE_FALLBACK,
    );
  });

  it("prefers an explicit metadata image over static artwork", () => {
    expect(resolveBadgeImageSrc("ipfs://bafytestcid", "Governor", true)).toBe(
      "/ipfs/bafytestcid",
    );
  });

  it("falls back safely without looping on image error", () => {
    let src = "/ipfs/broken";
    const img = {
      getAttribute: () => src,
      set src(value: string) {
        src = value;
      },
    } as unknown as HTMLImageElement;

    handleBadgeImageError(img, "Governor", true);
    expect(src).toBe("/badges/official/governor.webp");

    handleBadgeImageError(img, "Governor", true);
    expect(src).toBe(OFFICIAL_BADGE_FALLBACK);

    handleBadgeImageError(img, "Governor", true);
    expect(src).toBe(OFFICIAL_BADGE_FALLBACK);
  });
});
