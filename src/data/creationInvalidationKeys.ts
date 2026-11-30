// Query keys to invalidate after a create transaction. The creator's User
// document lists their communities and managed badges, and User does not
// refetch on tab focus, so both creations must invalidate it.

export const createCommunityInvalidationKeys = (address?: string) => [
  ["communities"],
  ["community"],
  ["user", address?.toLowerCase()],
];

export const createBadgeInvalidationKeys = (
  communityId?: string,
  address?: string,
) => [
  ["badges"],
  ["badge"],
  ...(communityId ? [["community", communityId], ["communities"]] : []),
  ["user", address?.toLowerCase()],
];
