import { Address } from "viem";
import { truncateAddress } from "@/utils/string";

/** The creator fields the Badge query selects (createdBy). */
export interface BadgeCreatorSource {
  creatorAddress?: string | null;
  createdBy?: {
    id: string;
    name?: string | null;
    bio?: string | null;
    imageUrl?: string | null;
  } | null;
}

export interface BadgeCreatorTag {
  id: Address;
  name: string;
  bio?: string;
  /** null when the creator has no image, so the avatar sends no User lookup. */
  imageUrl: string | null;
}

/**
 * What the badge page shows for the creator, read from the Badge query
 * itself. Before, the page waited for the Badge and then asked for the
 * creator's whole User document only for its name, bio and image.
 *
 * @param badge The badge from the Badge query
 * @returns The creator's tag, or undefined when the badge has no creator
 */
export const badgeCreatorTag = (
  badge?: BadgeCreatorSource | null,
): BadgeCreatorTag | undefined => {
  const id = (badge?.createdBy?.id ?? badge?.creatorAddress)?.toLowerCase() as
    | Address
    | undefined;
  if (!id) return undefined;

  const creator = badge?.createdBy;
  return {
    id,
    name: creator?.name || truncateAddress(id),
    bio: creator?.bio ?? undefined,
    imageUrl: creator?.imageUrl ?? null,
  };
};
