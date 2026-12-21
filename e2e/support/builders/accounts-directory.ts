import { getAddress, type Address } from "viem";
import type { SubgraphFake } from "../backends/subgraph";
import { badge, memberWithProfile, user, type OverlayOp, type ProtocolRole, type UserEntity } from "./entities";

/**
 * Builders for the accounts directory (/accounts).
 */

/**
 * A creation time later than any real one (the year 2100, in seconds), so
 * that a member made here is among the first of the directory's "Newest"
 * order whatever else is on the chain. Add a small number to order several.
 */
export const FAR_FUTURE = 4_102_444_800;

/**
 * A member that exists only in the subgraph fake, for the directory: a
 * profile with a name, and optionally a creation time (what "Newest" sorts
 * by), protocol roles (what the role filter reads) and `User.name` (what
 * "Name" sorts by; without `sortName` the name is in the metadata only,
 * as it is for members the chain follower indexes).
 */
export function directoryMember(input: {
  address: string;
  profileBadgeId: string | bigint | number;
  name: string;
  bio?: string | null;
  createdAt?: number;
  roles?: ProtocolRole[];
  sortName?: boolean;
}): OverlayOp[] {
  const profileBadgeId = String(input.profileBadgeId);
  const fields: Partial<Omit<UserEntity, "id">> = {};
  if (input.roles) {
    fields.protocolRoles = input.roles;
    fields.protocolRoleCount = input.roles.length;
  }
  if (input.sortName) fields.name = input.name;
  return [
    ...memberWithProfile({
      address: input.address,
      profileBadgeId,
      name: input.name,
      bio: input.bio,
    }),
    ...(input.createdAt === undefined ? [] : [badge(profileBadgeId, { createdAt: String(input.createdAt) })]),
    ...(Object.keys(fields).length ? [user(input.address, fields)] : []),
  ];
}

/**
 * Addresses the directory lists when nothing is filtered, as a set of
 * lowercase addresses: every user with a profile.
 */
export async function directoryAddresses(subgraph: SubgraphFake): Promise<Set<string>> {
  const users = await subgraph.entities("User");
  return new Set(users.filter((entry) => entry.profile != null).map((entry) => entry.id.toLowerCase()));
}

/** The address with its EIP-55 checksum. */
export const checksummed = (address: string): Address => getAddress(address);
