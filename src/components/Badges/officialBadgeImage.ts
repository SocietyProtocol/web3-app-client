import { resolveImageSrc } from "@/components/Avatar/ImageDisplay";

export const OFFICIAL_BADGE_FALLBACK = "/official-badge.svg";
export const DEFAULT_BADGE_FALLBACK = "/badge.svg";

/**
 * Canonical artwork for Society Protocol's 14 official badges (Figma 5163:2,
 * updated 2026-12-17). Keyed by lowercased, single-spaced on-chain badge name
 * and applied only when `isOfficial` is true so non-official badges cannot
 * spoof official medallions.
 */
const OFFICIAL_BADGE_IMAGES: Readonly<Record<string, string>> = {
  "sp dao": "/badges/official/dao.webp",
  dao: "/badges/official/dao.webp",
  "security council": "/badges/official/security-council.webp",
  governor: "/badges/official/governor.webp",
  "bronze vip": "/badges/official/vip-b.webp",
  "vip b": "/badges/official/vip-b.webp",
  "silver vip": "/badges/official/vip-s.webp",
  "vip s": "/badges/official/vip-s.webp",
  "gold vip": "/badges/official/vip-g.webp",
  "vip g": "/badges/official/vip-g.webp",
  advisor: "/badges/official/advisor.webp",
  "core team": "/badges/official/core-team.webp",
  contributor: "/badges/official/contributor.webp",
  "ico participant": "/badges/official/ico-participant.webp",
  moderator: "/badges/official/moderator.webp",
  "creative contest winner": "/badges/official/creative-contest-winner.webp",
  tutor: "/badges/official/tutor.webp",
  "top critic": "/badges/official/top-critic.webp",
};

function normalizeBadgeName(name?: string | null): string {
  return (name ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

export function getOfficialBadgeArtwork(
  name?: string | null,
  isOfficial?: boolean | null,
): string | undefined {
  if (!isOfficial) return undefined;
  return OFFICIAL_BADGE_IMAGES[normalizeBadgeName(name)];
}

export function getBadgeFallbackSrc(
  name?: string | null,
  isOfficial?: boolean | null,
): string {
  return (
    getOfficialBadgeArtwork(name, isOfficial) ??
    (isOfficial ? OFFICIAL_BADGE_FALLBACK : DEFAULT_BADGE_FALLBACK)
  );
}

/**
 * Resolves the avatar `src` for a badge: explicit metadata image wins unless
 * empty or still pointing at the generic `/official-badge.svg` placeholder, in
 * which case matching official badges use their bespoke medallion artwork.
 */
export function resolveBadgeImageSrc(
  imageUrl?: string | null,
  name?: string | null,
  isOfficial?: boolean | null,
): string {
  const resolved = resolveImageSrc(imageUrl);
  if (resolved && resolved !== OFFICIAL_BADGE_FALLBACK) {
    return resolved;
  }
  return getBadgeFallbackSrc(name, isOfficial);
}

/**
 * Safe `onError` handler that falls back to official artwork first and then
 * to the generic SVG placeholder without looping.
 */
export function handleBadgeImageError(
  img: HTMLImageElement,
  name?: string | null,
  isOfficial?: boolean | null,
): void {
  const finalFallback = isOfficial
    ? OFFICIAL_BADGE_FALLBACK
    : DEFAULT_BADGE_FALLBACK;
  const preferred = getOfficialBadgeArtwork(name, isOfficial);
  const currentPath = img.getAttribute("src") ?? "";

  if (preferred && currentPath !== preferred && currentPath !== finalFallback) {
    img.src = preferred;
    return;
  }
  if (currentPath !== finalFallback) {
    img.src = finalFallback;
  }
}
