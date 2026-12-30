import {
  Address,
  isAddress,
  parseEventLogs,
  TransactionReceipt,
} from "viem";
import {
  Badge_filter,
  BadgeDetailsDocument,
  BadgeDetailsQuery,
  BadgesDocument,
  BadgesQuery,
  execute,
  InputMaybe,
} from "../../../.graphclient";
import { defaultOptions } from "./consts";
import { BadgeCategory, BadgeQueryOptions, FullBadgeData } from "./types";
import { SocietyProtocolBadgesABI } from "@/abis/SocietyProtocolBadges";
import { requireGraphData } from "@/lib/graph-response";
import { isNumericId } from "@/utils/string";

const NUMERIC_ID_RE = /^\d+$/;

/**
 * Compares two badge IDs numerically when both are decimal integers (matching
 * uint256 token IDs on-chain), falling back to lexicographic order otherwise.
 */
export const compareBadgeIds = (a: string, b: string): number => {
  if (NUMERIC_ID_RE.test(a) && NUMERIC_ID_RE.test(b)) {
    const diff = BigInt(a) - BigInt(b);
    return diff < BigInt(0) ? -1 : diff > BigInt(0) ? 1 : 0;
  }
  return a.localeCompare(b);
};

/**
 * Returns a copy of `badges` ordered numerically by `id`.
 */
export const sortBadgesById = <T extends { id: string }>(
  badges: readonly T[],
  direction: "asc" | "desc" = "desc",
): T[] => {
  const multiplier = direction === "asc" ? 1 : -1;
  return [...badges].sort((a, b) => compareBadgeIds(a.id, b.id) * multiplier);
};

/**
 * The text to show in the "Created by: Address" field. The page address
 * keeps only a whole address, so the typed text is kept beside it: it is
 * shown while it stands for the stored address (a partial text stands for
 * none), and the stored address wins once it changes from elsewhere (a
 * link, back/forward). The text is read as `addressParser` (src/lib/nuqs.ts)
 * reads it; that parser is not imported here because this module is also
 * loaded on the server (the badge page's metadata), where nuqs's
 * createParser cannot be called.
 */
export const createdByAddressText = (
  typed: string,
  stored: Address | null,
): string => {
  const typedAddress = isAddress(typed) ? typed.trim().toLowerCase() : null;
  return typedAddress === stored ? typed : (stored ?? "");
};

/**
 * Merges the provided options with the default options.
 *
 * @param options Options to merge
 * @returns Merged options
 */
export const mergeOptions = (
  options?: BadgeQueryOptions,
): BadgeQueryOptions & {
  pageSize: number;
} => {
  const { searchText, creatorAddress, managerAddress, holderAddress } =
    options || {};

  return {
    ...defaultOptions,
    ...options,
    managerAddress: managerAddress?.trim().toLowerCase(),
    creatorAddress: creatorAddress?.trim().toLowerCase(),
    holderAddress: holderAddress?.trim().toLowerCase(),
    searchText: (searchText ?? defaultOptions.searchText)
      ?.trim()
      .replace(/\s+/g, " "),
  };
};

/**
 * Builds a where clause for querying badges based on the provided options.
 *
 * @param options Options to build the where clause from
 * @returns Where clause object
 */
export const buildWhereClause = (options: {
  searchText?: string | null;
  creatorAddress?: string | null;
  managerAddress?: string | null;
  holderAddress?: string | null;
  includeProfile?: boolean;
  isCommunity?: boolean;
  categories?: BadgeCategory[];
}) => {
  const {
    searchText,
    creatorAddress,
    managerAddress,
    holderAddress,
    includeProfile,
    isCommunity,
    categories,
  } = options;

  const whereClauses: InputMaybe<InputMaybe<Badge_filter>[]> = [];

  if (creatorAddress) {
    whereClauses.push({
      creatorAddress_contains_nocase: creatorAddress,
    });
  }

  if (managerAddress) {
    whereClauses.push({
      managers_: {
        id: managerAddress.trim().toLowerCase(),
      },
    });
  }

  if (holderAddress) {
    whereClauses.push({
      holders_: {
        id: holderAddress,
      },
    });
  }

  if (searchText && searchText.trim() !== "") {
    const trimmedSearch = searchText.trim();
    whereClauses.push({
      or: [
        { name_contains_nocase: trimmedSearch },
        { creatorAddress_contains_nocase: trimmedSearch },
        { id: trimmedSearch },
        ...(includeProfile
          ? [{ profileUser_: { name_contains_nocase: trimmedSearch } }]
          : []),
      ],
    });
  }

  if (!includeProfile) {
    whereClauses.push({ isProfile: false });
  }

  if (isCommunity !== undefined) {
    whereClauses.push({ isCommunity });
  }

  if (categories && categories.length === 0) {
    whereClauses.push({ id: "0x" });
  }

  if (categories && categories.length > 0) {
    const showOfficial = categories.includes(BadgeCategory.Official);
    const showCommunity = categories.includes(BadgeCategory.Community);
    const showIndividual = categories.includes(BadgeCategory.Individual);

    if (!(showOfficial && showCommunity && showIndividual)) {
      const orClauses: InputMaybe<Badge_filter>[] = [];
      if (showOfficial) orClauses.push({ isOfficial: true });
      if (showCommunity)
        orClauses.push({ isOfficial: false, isCommunity: true });
      if (showIndividual)
        orClauses.push({ isOfficial: false, isCommunity: false });

      whereClauses.push({ or: orClauses });
    }
  }

  return { and: whereClauses };
};

/**
 * Fetches a badge by its ID. Of its holders and managers, up to 1,000 each, it
 * keeps only what is shown: the badge page is rendered from this answer and
 * carries it to the browser, and the bios alone were most of both.
 *
 * @param id Badge ID
 * @returns Badge data
 */
export const fetchBadge = async (id: string) => {
  if (!isNumericId(id)) return { badge: null };

  const res = await execute(BadgeDetailsDocument, {
    id,
  });

  const data = res.data as BadgeDetailsQuery | undefined;
  // Null together with errors is a failed lookup, not a badge that does not exist.
  const failed = !data?.badge && res.errors?.length;
  const { badge } = requireGraphData(failed ? undefined : data, "Badge");
  return {
    badge: badge && {
      ...badge,
      holders: badge.holders.map(({ id, name, imageUrl }) => ({
        id,
        name,
        imageUrl,
      })),
      managers: badge.managers.map(({ id, name, imageUrl, bio }) => ({
        id,
        name,
        imageUrl,
        bio,
      })),
    },
  };
};

/**
 * Fetches badges based on the provided query options.
 *
 * @param options Query options
 * @returns Badges data
 */
export const fetchBadges = async (options?: BadgeQueryOptions) => {
  const mergedOptions = mergeOptions(options);

  const where = buildWhereClause({
    searchText: mergedOptions.searchText,
    creatorAddress: mergedOptions.creatorAddress,
    managerAddress: mergedOptions.managerAddress,
    holderAddress: mergedOptions.holderAddress,
    includeProfile: mergedOptions.includeProfile,
    isCommunity: mergedOptions.isCommunity,
    categories: mergedOptions.categories,
  });

  const res = await execute(BadgesDocument, {
    first: mergedOptions.pageSize,
    skip: mergedOptions.skip,
    orderBy: mergedOptions.orderBy,
    orderDirection: mergedOptions.orderDirection,
    where,
  });

  return requireGraphData(res.data as BadgesQuery | undefined, "Badges");
};

/**
 * Gets the badge permissions for a user.
 *
 * @param badge Badge data
 * @param userAddress User address
 * @returns Badge permissions { canMint: boolean, canBurn: boolean, canTransfer: boolean }
 */
export const getBadgePermissions = (
  badge: FullBadgeData,
  userAddress: Address,
) => {
  const normalizedAddress = userAddress.toLowerCase();

  const mintersSet = new Set(
    badge.minters.flatMap((minter) =>
      minter.holders.map((holder) => holder.id.toLowerCase()),
    ),
  );

  const burnersSet = new Set(
    badge.burners.flatMap((burner) =>
      burner.holders.map((holder) => holder.id.toLowerCase()),
    ),
  );

  const transferersSet = new Set(
    badge.transferers.flatMap((transferer) =>
      transferer.holders.map((holder) => holder.id.toLowerCase()),
    ),
  );

  return {
    canMint: mintersSet.has(normalizedAddress),
    canBurn: burnersSet.has(normalizedAddress),
    canTransfer: transferersSet.has(normalizedAddress),
  };
};

/**
 * Decodes the created badge ID from a transaction receipt.
 *
 * @param receipt Transaction receipt
 * @returns Created badge ID or null if not found
 */
export const decodeBadgeId = (receipt: TransactionReceipt) =>
  parseEventLogs({
    abi: SocietyProtocolBadgesABI,
    logs: receipt.logs,
    eventName: "BadgeCreated",
  }).at(-1)?.args.id ?? null;
