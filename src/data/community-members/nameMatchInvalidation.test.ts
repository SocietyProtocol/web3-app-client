import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryKey } from "@tanstack/react-query";
import { NAME_MATCH_QUERY_KEY_PREFIX } from "./queryKeys";

const ADDRESS = "0x1111111111111111111111111111111111111111" as const;

const graph = vi.hoisted(() => ({ execute: vi.fn() }));
const useTransaction = vi.hoisted(() =>
  vi.fn((options: unknown) => ({ ...(options as object), reset: vi.fn() })),
);

vi.mock("../../../.graphclient", () => ({
  execute: graph.execute,
  CommunityMembersDocument: "CommunityMembersDocument",
  UsersDocument: "UsersDocument",
}));
vi.mock("@/hooks/useTransaction", () => ({
  useTransaction: (options: unknown) => useTransaction(options),
}));
vi.mock("@/hooks/useChainVar", () => ({
  useChainVar: () => "0x3333333333333333333333333333333333333333",
}));
vi.mock("wagmi", () => ({
  useAccount: () => ({ address: ADDRESS }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ generateAuthPayload: vi.fn() }),
}));
vi.mock("@/data/users/useUserQuery", () => ({
  useUserQuery: () => ({ isLoading: false, data: undefined }),
}));
vi.mock("@/data/users/useProfileId", () => ({
  useProfileId: () => ({ queryKey: ["profile-id", ADDRESS] }),
}));
vi.mock("@/lib/posthog", () => ({ capturePostHogEvent: vi.fn() }));
// The hooks only use these React hooks, so they can run outside React.
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useMemo: (factory: () => unknown) => factory(),
  useCallback: (callback: unknown) => callback,
  useRef: (current: unknown) => ({ current }),
}));
vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-query")>()),
  useMutation: () => ({ mutateAsync: vi.fn(), reset: vi.fn() }),
  useQueryClient: () => ({}),
}));

const { fetchCachedNameMatchedMemberIds } = await import("./utils");
const { useProfileMutation } =
  await import("@/components/AccountSetup/useProfileMutation");
const { useAcceptInvitationMutation } =
  await import("@/components/ProfileDataCard/useAcceptInvitationMutation");

const invalidatedKeys = () =>
  (
    useTransaction.mock.calls.at(-1)?.[0] as {
      queryKeysToInvalidateOnSuccess: QueryKey[];
    }
  ).queryKeysToInvalidateOnSuccess;

/**
 * Caches a lookup, runs the mutation's invalidations like useTransaction
 * does on success, and reports whether the same search fetches it again.
 */
const lookupRefetchedAfter = async (keys: QueryKey[]) => {
  const queryClient = new QueryClient();
  await fetchCachedNameMatchedMemberIds(queryClient, "116", "alice");
  await Promise.all(
    keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  );
  await fetchCachedNameMatchedMemberIds(queryClient, "116", "alice");
  queryClient.clear();
  return (
    graph.execute.mock.calls.filter(
      ([document]) => document === "UsersDocument",
    ).length === 2
  );
};

describe("mutations that change who a member search matches", () => {
  beforeEach(() => {
    useTransaction.mockClear();
    graph.execute.mockReset();
    graph.execute.mockResolvedValue({ data: { users: [{ id: "0xa1" }] } });
  });

  it("saving a profile marks the name-match lookup stale", async () => {
    useProfileMutation();
    expect(invalidatedKeys()).toContainEqual([...NAME_MATCH_QUERY_KEY_PREFIX]);
    expect(await lookupRefetchedAfter(invalidatedKeys())).toBe(true);
  });

  it("accepting an invitation marks the name-match lookup stale", async () => {
    useAcceptInvitationMutation({});
    expect(invalidatedKeys()).toContainEqual([...NAME_MATCH_QUERY_KEY_PREFIX]);
    expect(await lookupRefetchedAfter(invalidatedKeys())).toBe(true);
  });

  it("the lookup is reused when nothing is invalidated", async () => {
    expect(await lookupRefetchedAfter([])).toBe(false);
  });
});
