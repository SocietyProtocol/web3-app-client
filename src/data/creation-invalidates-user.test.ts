import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { getAddress } from "viem";

const { executeMock } = vi.hoisted(() => ({ executeMock: vi.fn() }));

vi.mock("../../.graphclient", () => ({
  execute: executeMock,
  UserDocument: { kind: "Document", name: "User" },
}));

import { userQueryOptions } from "./users/useUserQuery";
import {
  createBadgeInvalidationKeys,
  createCommunityInvalidationKeys,
} from "./creationInvalidationKeys";

// The creator's User document lists their communities and managed badges, and
// it no longer refetches on tab focus, so creating either must invalidate it.
// Checksummed (mixed case), as wallets report it; the User key is lowercase.
const CREATOR = getAddress("0xabcdef0000000000000000000000000000000001");

describe("creating a community or badge refreshes the creator's User", () => {
  let client: QueryClient;
  let unsubscribe: (() => void) | undefined;

  beforeEach(async () => {
    vi.clearAllMocks();
    executeMock.mockResolvedValue({ data: { user: { id: CREATOR } } });
    client = new QueryClient({
      defaultOptions: { queries: { staleTime: Infinity, retry: false } },
    });
    client.mount();
    const observer = new QueryObserver(client, userQueryOptions(CREATOR));
    unsubscribe = observer.subscribe(() => {});
    await vi.waitFor(() =>
      expect(observer.getCurrentResult().isSuccess).toBe(true),
    );
    expect(executeMock).toHaveBeenCalledTimes(1);
  });

  afterEach(() => {
    unsubscribe?.();
    client.unmount();
    client.clear();
  });

  const invalidate = (keys: unknown[][]) =>
    Promise.all(keys.map((queryKey) => client.invalidateQueries({ queryKey })));

  it("community creation", async () => {
    await invalidate(createCommunityInvalidationKeys(CREATOR));
    expect(executeMock).toHaveBeenCalledTimes(2);
  });

  it("standalone badge creation", async () => {
    await invalidate(createBadgeInvalidationKeys(undefined, CREATOR));
    expect(executeMock).toHaveBeenCalledTimes(2);
  });

  it("community badge creation", async () => {
    await invalidate(createBadgeInvalidationKeys("7", CREATOR));
    expect(executeMock).toHaveBeenCalledTimes(2);
  });
});
