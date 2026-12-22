import { UserData } from "@/data/users/types";

export type UsersModalSortOption = "newest" | "name";

export type UsersModalUser = Pick<UserData, "id" | "name" | "bio" | "imageUrl"> & {
  /** Optional timestamp used when `enableSort` sorts by "newest". */
  createdAt?: number | string | null;
};

function parseTimestamp(value?: number | string | null): number | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const asNumber = Number(value);
  if (Number.isFinite(asNumber)) {
    return asNumber;
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

export function filterAndSortUsers<T extends UsersModalUser>(
  users: readonly T[],
  options: {
    searchQuery?: string;
    sortBy?: UsersModalSortOption;
  },
): T[] {
  const query = options.searchQuery?.trim().toLowerCase() ?? "";
  const sortBy = options.sortBy ?? "newest";

  const filtered = query
    ? users.filter((user) => {
        const name = user.name?.toLowerCase() ?? "";
        const id = user.id.toLowerCase();
        return name.includes(query) || id.includes(query);
      })
    : [...users];

  if (sortBy === "name") {
    return filtered.sort((a, b) => {
      const aName = a.name?.trim();
      const bName = b.name?.trim();
      const aHasName = Boolean(aName);
      const bHasName = Boolean(bName);

      if (aHasName !== bHasName) {
        return aHasName ? -1 : 1;
      }

      const labelCompare = (aName || a.id).localeCompare(bName || b.id, undefined, {
        sensitivity: "base",
      });
      if (labelCompare !== 0) {
        return labelCompare;
      }

      return a.id.toLowerCase().localeCompare(b.id.toLowerCase());
    });
  }

  const hasAnyTimestamp = filtered.some(
    (user) => parseTimestamp(user.createdAt) !== null,
  );
  if (!hasAnyTimestamp) {
    return filtered;
  }

  return filtered
    .map((user, index) => ({
      user,
      index,
      timestamp: parseTimestamp(user.createdAt),
    }))
    .sort((a, b) => {
      if (a.timestamp === null && b.timestamp === null) {
        return a.index - b.index;
      }
      if (a.timestamp === null) return 1;
      if (b.timestamp === null) return -1;
      if (b.timestamp !== a.timestamp) {
        return b.timestamp - a.timestamp;
      }
      return a.index - b.index;
    })
    .map(({ user }) => user);
}
