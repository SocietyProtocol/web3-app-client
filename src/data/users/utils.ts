import {
  execute,
  InputMaybe,
  ProtocolRole,
  User_filter,
  UsersDocument,
  UsersQuery,
} from "../../../.graphclient";
import { requireGraphData } from "@/lib/graph-response";
import {
  ALL_ACCOUNT_ROLES,
  AccountRole,
  AccountSortOption,
} from "../accounts/types";
import { defaultOptions } from "./consts";
import { UserQueryOptions } from "./types";
import { appChainId, getLegacyMap } from "./legacyAccounts";

/**
 * Most ids one `id_in` filter may hold: the query gateway refuses a Users
 * request whose filter has a longer list (its `maxArrayLength`), so longer
 * lists are sent in chunks of this size.
 */
export const MAX_ID_IN = 64;

const ACCOUNT_ROLE_TO_PROTOCOL: Record<
  Exclude<AccountRole, AccountRole.Basic>,
  ProtocolRole
> = {
  [AccountRole.Governors]: "GOVERNOR" as ProtocolRole,
  [AccountRole.Contributors]: "CONTRIBUTOR" as ProtocolRole,
  [AccountRole.CoreTeam]: "CORE_TEAM" as ProtocolRole,
  [AccountRole.Advisors]: "ADVISOR" as ProtocolRole,
  [AccountRole.Moderators]: "MODERATOR" as ProtocolRole,
};

export const isUnfilteredAccountRoles = (
  roles?: AccountRole[] | null,
): boolean => {
  if (!roles || roles.length === 0) {
    return true;
  }
  if (roles.length !== ALL_ACCOUNT_ROLES.length) {
    return false;
  }
  return ALL_ACCOUNT_ROLES.every((role) => roles.includes(role));
};

/**
 * Merges the provided options with the default options.
 *
 * @param options Options to merge
 * @returns Merged options
 */
export const mergeOptions = (
  options?: UserQueryOptions,
): Omit<UserQueryOptions, "orderBy"> & {
  pageSize: number;
  orderBy: AccountSortOption;
  orderDirection: "asc" | "desc";
} => {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { searchText, onSuccess, ...rest } = options || {};
  const orderBy = options?.orderBy ?? defaultOptions.orderBy;

  return {
    ...defaultOptions,
    ...rest,
    searchText: (searchText ?? defaultOptions.searchText)
      ?.toLowerCase()
      .trim()
      .replace(/\s+/g, " "),
    orderBy,
    orderDirection: orderBy === AccountSortOption.Name ? "asc" : "desc",
    skip: options?.skip ?? 0,
  };
};

/**
 * Builds a where clause for querying users based on the provided options.
 *
 * @param options Options to build the where clause from
 * @returns Where clause object
 */
export const buildWhereClause = (options: {
  searchText?: string | null;
  includeUnregistered?: boolean;
  roles?: AccountRole[] | null;
  excludeIds?: string[];
}) => {
  const { searchText, includeUnregistered, roles, excludeIds } = options;

  const whereClauses: InputMaybe<InputMaybe<User_filter>[]> = [];

  if (searchText && searchText.trim() !== "") {
    const trimmedSearch = searchText.trim();
    whereClauses.push({
      or: [
        { name_contains_nocase: trimmedSearch },
        { metadata_: { name_contains_nocase: trimmedSearch } },
        {
          id: trimmedSearch,
        },
      ],
    });
  }

  if (!includeUnregistered) {
    whereClauses.push({ profile_not: null });
  }

  if (excludeIds && excludeIds.length > 0) {
    whereClauses.push({ id_not_in: excludeIds });
  }

  if (!isUnfilteredAccountRoles(roles)) {
    const roleClauses: User_filter[] = [];
    for (const role of roles ?? []) {
      if (role === AccountRole.Basic) {
        roleClauses.push({ protocolRoleCount: 0 });
        continue;
      }
      roleClauses.push({
        protocolRoles_contains: [ACCOUNT_ROLE_TO_PROTOCOL[role]],
      });
    }
    if (roleClauses.length === 1) {
      whereClauses.push(roleClauses[0]);
    } else if (roleClauses.length > 1) {
      whereClauses.push({ or: roleClauses });
    }
  }

  return { and: whereClauses };
};

/**
 * Old wallets to hide from the directory: only those whose Light Account
 * already has a profile, so a member never disappears (old profile shown
 * until the new one exists) and never appears twice. Reuses the Users
 * query with an `id_in` filter, so no new persisted operation is needed.
 *
 * @param chainId Chain whose legacy map applies (the app's chain)
 * @returns Lowercase old-wallet ids
 */
export const fetchMigratedLegacyAccounts = async (
  chainId: number = appChainId(),
): Promise<string[]> => {
  const legacy = getLegacyMap(chainId);
  const ownerBySmart = new Map(
    Object.entries(legacy).map(([eoa, smart]) => [smart.toLowerCase(), eoa]),
  );
  const smarts = [...ownerBySmart.keys()];
  const migrated: string[] = [];

  for (let index = 0; index < smarts.length; index += MAX_ID_IN) {
    const res = await execute(UsersDocument, {
      first: MAX_ID_IN,
      skip: 0,
      // The query gateway only allows the directory's orderings for Users.
      orderBy: "profile__createdAt",
      orderDirection: "asc",
      where: {
        id_in: smarts.slice(index, index + MAX_ID_IN),
        profile_not: null,
      },
    });
    const data = requireGraphData(
      res.data as UsersQuery | undefined,
      "Users",
    );
    for (const user of data.users) {
      const eoa = ownerBySmart.get(user.id.toLowerCase());
      if (eoa) migrated.push(eoa);
    }
  }

  return migrated;
};

/**
 * Which of the given addresses have a User in the subgraph, in one Users
 * request per MAX_ID_IN addresses (instead of one heavy User request each).
 * Sorted by name: the directory's other sort, profile__createdAt, would drop
 * users without a profile, and any User counts here.
 *
 * @param addresses Addresses to look up, any case
 * @returns Lowercase ids of the addresses that have a User
 */
export const fetchExistingUserIds = async (
  addresses: readonly string[],
): Promise<string[]> => {
  const ids = [...new Set(addresses.map((address) => address.toLowerCase()))];
  const existing = new Set<string>();

  for (let index = 0; index < ids.length; index += MAX_ID_IN) {
    const chunk = ids.slice(index, index + MAX_ID_IN);
    const res = await execute(UsersDocument, {
      first: chunk.length,
      skip: 0,
      orderBy: "name",
      orderDirection: "asc",
      where: { id_in: chunk },
    });
    const data = requireGraphData(res.data as UsersQuery | undefined, "Users");
    for (const user of data.users) existing.add(user.id.toLowerCase());
  }

  return [...existing];
};

/**
 * Fetches users based on the provided query options.
 *
 * @param options Query options
 * @param excludeIds Old wallets to hide; looked up when not given
 * @returns Users data
 */
export const fetchUsers = async (
  options?: UserQueryOptions,
  excludeIds?: string[],
) => {
  const mergedOptions = mergeOptions(options);

  const where = buildWhereClause({
    searchText: mergedOptions.searchText,
    includeUnregistered: mergedOptions.includeUnregistered,
    roles: mergedOptions.roles,
    excludeIds: excludeIds ?? (await fetchMigratedLegacyAccounts()),
  });

  const res = await execute(UsersDocument, {
    first: mergedOptions.pageSize,
    skip: mergedOptions.skip,
    orderBy: mergedOptions.orderBy,
    orderDirection: mergedOptions.orderDirection,
    where,
  });

  return requireGraphData(res.data as UsersQuery | undefined, "Users");
};
