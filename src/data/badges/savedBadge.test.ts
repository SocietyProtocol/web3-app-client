import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryKey, QueryObserver } from "@tanstack/react-query";

/** What an edited badge shows while the subgraph has not read its metadata file. */
const URI = "https://ipfs.example/ipfs/bafynewmetadata";

const mocks = vi.hoisted(() => ({
  client: undefined as unknown,
  uri: "",
  useTransaction: vi.fn((options: unknown) => ({ ...(options as object), txReceipt: {} })),
}));

vi.mock("../../../.graphclient", () => ({}));
vi.mock("@/hooks/useTransaction", () => ({
  useTransaction: (options: unknown) => mocks.useTransaction(options),
}));
vi.mock("@/hooks/useChainVar", () => ({ useChainVar: () => "0x3333333333333333333333333333333333333333" }));
vi.mock("@/hooks/useMutateMetadata", () => ({ useMutateMetadata: () => ({}) }));
vi.mock("@/hooks/useDebounceValue", () => ({ useDebounceValue: (value: unknown) => value }));
vi.mock("@/data/badges/useBadge", () => ({ useBadge: () => ({}) }));
vi.mock("@/lib/posthog", () => ({ capturePostHogEvent: vi.fn() }));
vi.mock("wagmi", () => ({ useAccount: () => ({}) }));
vi.mock("@/data/badges/decodeUtils", () => ({
  decodeBadgeModified: () => ({ id: BigInt(42), name: "Badge", metadataURI: mocks.uri }),
}));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useMemo: (factory: () => unknown) => factory(),
  useCallback: (callback: unknown) => callback,
}));
vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-query")>()),
  useQueryClient: () => mocks.client,
}));

import { CommunityBadgeRole } from "@/components/Communities/CommunityDetails/Settings/badgeTypes";
import { useUpdateBadge } from "@/components/Badges/BadgeEdit/useUpdateBadge";
import { useUpdateBadge as useUpdateCommunityBadge } from "@/components/Communities/CommunityDetails/Settings/useUpdateBadge";

// Called outside a component on purpose; the aliases keep the rules of hooks
// from mistaking this for a render.
const runBadgeHook = useUpdateBadge;
const runCommunityBadgeHook = useUpdateCommunityBadge;

const fetchMock = vi.fn<Parameters<typeof fetch>, ReturnType<typeof fetch>>();
let client: QueryClient;
let badge: { id: string; uri: string; metadata: { description: string; imageUrl: string } | null };

beforeEach(() => {
  vi.useFakeTimers();
  client = new QueryClient();
  mocks.client = client;
  mocks.uri = URI;
  fetchMock.mockImplementation(async () => Response.json({ data: { badge } }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(async () => {
  await vi.advanceTimersByTimeAsync(120_000);
  client.clear();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe.each([
  ["the badge page", () => runBadgeHook({ badgeId: "42" }), ["badges"]],
  [
    "the community settings",
    () => runCommunityBadgeHook({ communityId: "5", badgeId: "42", badgeRole: CommunityBadgeRole.member }),
    ["community", "5"],
  ],
])("after a badge is edited on %s", (_name, runHook, related) => {
  /** What useTransaction does on success. */
  const succeed = async () => {
    runHook();
    const options = mocks.useTransaction.mock.calls.at(-1)![0] as {
      queryKeysToInvalidateOnSuccess: QueryKey[];
      onSuccess: (receipt: object) => void;
    };
    await Promise.all(
      options.queryKeysToInvalidateOnSuccess.map((queryKey) => client.invalidateQueries({ queryKey })),
    );
    options.onSuccess({});
    await vi.advanceTimersByTimeAsync(0);
  };

  it("asks again until the badge has the metadata of the saved URI", async () => {
    badge = { id: "42", uri: URI, metadata: null };
    await succeed();
    client.setQueryData(related, "pending");
    await vi.advanceTimersByTimeAsync(15_000);
    expect(client.getQueryState(related)?.isInvalidated).toBe(false);

    badge = { id: "42", uri: URI, metadata: { description: "New", imageUrl: "https://ipfs.example/ipfs/bafynew" } };
    await vi.advanceTimersByTimeAsync(5_000);
    expect(client.getQueryData(["badge", "42"])).toMatchObject({
      badge: { description: "New", imageUrl: "https://ipfs.example/ipfs/bafynew" },
    });
    expect(client.getQueryState(related)?.isInvalidated).toBe(true);

    const asked = fetchMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetchMock).toHaveBeenCalledTimes(asked);
  });

  it("does not ask twice in a row for a badge on screen", async () => {
    badge = { id: "42", uri: "https://ipfs.example/ipfs/bafyoldmetadata", metadata: null };
    const refetch = vi.fn(async () => ({ badge }));
    const unsubscribe = new QueryObserver(client, { queryKey: ["badge", "42"], queryFn: refetch }).subscribe(() => {});
    await vi.advanceTimersByTimeAsync(0);
    refetch.mockClear();

    badge = { id: "42", uri: URI, metadata: null };
    await succeed();
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("does not ask again when the refetched badge has the metadata", async () => {
    badge = { id: "42", uri: URI, metadata: { description: "New", imageUrl: "https://ipfs.example/ipfs/bafynew" } };
    const unsubscribe = new QueryObserver(client, {
      queryKey: ["badge", "42"],
      queryFn: async () => ({ badge }),
    }).subscribe(() => {});
    await succeed();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetchMock).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("does not wait for metadata when the badge has none", async () => {
    mocks.uri = "";
    await succeed();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
