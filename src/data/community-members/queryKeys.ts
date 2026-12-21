/**
 * Prefix of every cached name-match lookup (see nameMatchQueryKey in
 * utils.ts). A display name lives on the user's profile, so a mutation that
 * changes a name or who is a member invalidates this prefix: the next
 * search then sees the change instead of a lookup up to five minutes old.
 *
 * It sits under "community-members", so mutations that invalidate
 * ["community-members"] mark it stale too. Such a mutation must list
 * ["community-members"] before ["community-members-infinite"]: invalidating
 * the infinite list refetches it at once, and its first page reads this
 * lookup, so the lookup has to be stale by then.
 */
export const NAME_MATCH_QUERY_KEY_PREFIX = [
  "community-members",
  "name-match",
] as const;
