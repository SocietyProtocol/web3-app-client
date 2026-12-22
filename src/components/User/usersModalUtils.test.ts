import { describe, expect, it } from "vitest";
import { filterAndSortUsers, type UsersModalUser } from "./usersModalUtils";

const makeUser = (overrides: Partial<UsersModalUser> & { id: string }): UsersModalUser => ({
  name: null,
  bio: null,
  imageUrl: null,
  ...overrides,
});

describe("filterAndSortUsers", () => {
  const users: UsersModalUser[] = [
    makeUser({ id: "0x3333", name: "charlie", createdAt: 100 }),
    makeUser({ id: "0x1111", name: "Alice", createdAt: 300 }),
    makeUser({ id: "0x2222", name: null, createdAt: 200 }),
    makeUser({ id: "0x4444", name: "bob", createdAt: null }),
  ];

  it("filters case-insensitively by name or address", () => {
    expect(
      filterAndSortUsers(users, { searchQuery: "ALICE" }).map((u) => u.id),
    ).toEqual(["0x1111"]);

    expect(
      filterAndSortUsers(users, { searchQuery: "0x22" }).map((u) => u.id),
    ).toEqual(["0x2222"]);

    expect(
      filterAndSortUsers(users, { searchQuery: "   " }).map((u) => u.id),
    ).toEqual(["0x1111", "0x2222", "0x3333", "0x4444"]);
  });

  it("sorts by newest timestamp descending with missing timestamps last", () => {
    expect(
      filterAndSortUsers(users, { sortBy: "newest" }).map((u) => u.id),
    ).toEqual(["0x1111", "0x2222", "0x3333", "0x4444"]);
  });

  it("preserves input order for newest when no timestamps are provided", () => {
    const noTimestamps = [
      makeUser({ id: "0xbbb", name: "Bob" }),
      makeUser({ id: "0xaaa", name: "Alice" }),
    ];

    expect(
      filterAndSortUsers(noTimestamps, { sortBy: "newest" }).map((u) => u.id),
    ).toEqual(["0xbbb", "0xaaa"]);
  });

  it("sorts by name case-insensitively with named users before unnamed addresses", () => {
    expect(
      filterAndSortUsers(users, { sortBy: "name" }).map((u) => u.id),
    ).toEqual(["0x1111", "0x4444", "0x3333", "0x2222"]);
  });

  it("returns empty array when search matches nothing", () => {
    expect(filterAndSortUsers(users, { searchQuery: "nonexistent" })).toEqual([]);
  });

  it("does not mutate the input array", () => {
    const snapshot = users.map((u) => u.id);
    filterAndSortUsers(users, { sortBy: "name" });
    expect(users.map((u) => u.id)).toEqual(snapshot);
  });
});
