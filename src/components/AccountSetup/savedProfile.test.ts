import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryKey, QueryObserver } from "@tanstack/react-query";
import { hydrateMetadata } from "@/lib/graph-response";

/**
 * What the User query's cache holds after a profile is saved, while the
 * subgraph has indexed the transaction but not yet read the metadata file.
 * The hook runs outside React, as in nameMatchInvalidation.test.ts.
 */
const OTHER = "0x2222222222222222222222222222222222222222";
const PICTURE = "https://ipfs.example/ipfs/bafynewpicture";
const OLD = { name: "Old name", bio: "Old bio", imageUrl: "https://ipfs.example/ipfs/bafyold" };
const NEW = { name: "New name", bio: "New bio", imageUrl: PICTURE };

type Metadata = typeof OLD | { name: string; bio: null; imageUrl: string | null };

const mocks = vi.hoisted(() => ({
  account: "",
  client: undefined as unknown,
  execute: vi.fn(),
  upload: vi.fn(),
  useTransaction: vi.fn((options: unknown) => ({
    ...(options as object),
    execute: vi.fn(),
    reset: vi.fn(),
  })),
}));

vi.mock("../../../.graphclient", () => ({ execute: mocks.execute, UserDocument: "User" }));
vi.mock("@/hooks/useTransaction", () => ({
  useTransaction: (options: unknown) => mocks.useTransaction(options),
}));
vi.mock("@/hooks/useChainVar", () => ({ useChainVar: () => "0x3333333333333333333333333333333333333333" }));
vi.mock("wagmi", () => ({ useAccount: () => ({ address: mocks.account }) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ generateAuthPayload: vi.fn() }) }));
vi.mock("@/data/users/useProfileId", () => ({ useProfileId: () => ({ queryKey: ["profile-id"] }) }));
vi.mock("@/lib/posthog", () => ({ capturePostHogEvent: vi.fn() }));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useMemo: (factory: () => unknown) => factory(),
  useCallback: (callback: unknown) => callback,
  useRef: (current: unknown) => ({ current }),
}));
vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-query")>()),
  useQueryClient: () => mocks.client,
  useQuery: ({ queryKey }: { queryKey: QueryKey }) => ({
    isLoading: false,
    data: (mocks.client as QueryClient).getQueryData(queryKey),
  }),
  useMutation: () => ({ mutateAsync: mocks.upload, reset: vi.fn() }),
}));

import { userQueryOptions } from "@/data/users/useUserQuery";
import { useProfileMutation } from "./useProfileMutation";

// Called outside a component on purpose; the alias keeps the rules of hooks
// from mistaking this for a render.
const runHookBody = useProfileMutation;

// A new one for each test: the page remembers what an address saved.
let testAddress: `0x${string}`;
let testCount = 0;
let client: QueryClient;
let metadata: Metadata | null;
let hasProfile: boolean;
let unsubscribe: () => void;
const fetchMock = vi.fn<Parameters<typeof fetch>, ReturnType<typeof fetch>>();

const answer = (id: string = testAddress) => ({
  user: {
    id,
    name: null,
    bio: null,
    imageUrl: null,
    metadata,
    profile: hasProfile ? { id: "7" } : null,
  },
});
const shown = (address: string = testAddress) => client.getQueryData<ReturnType<typeof answer>["user"]>(["user", address]);

/** Saves a profile, up to and including what useTransaction does on success. */
async function save(data: { name: string; bio: string; imageUrl: string | null }) {
  mocks.upload.mockResolvedValueOnce({ uri: "https://ipfs.example/ipfs/bafymetadata", imageUrl: data.imageUrl });
  const { mutate } = runHookBody();
  const options = mocks.useTransaction.mock.calls.at(-1)![0] as {
    queryKeysToInvalidateOnSuccess: QueryKey[];
    onSuccess: (receipt: object) => void;
  };
  await mutate({ ...data, imageUrl: data.imageUrl && "data:image/png;base64,AAAA" });
  return async () => {
    await Promise.all(
      options.queryKeysToInvalidateOnSuccess.map((queryKey) => client.invalidateQueries({ queryKey })),
    );
    options.onSuccess({ transactionHash: "0x01" });
    await vi.advanceTimersByTimeAsync(0);
  };
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
  client = new QueryClient();
  mocks.client = client;
  testAddress = `0x${String(++testCount).padStart(40, "0")}`;
  mocks.account = testAddress;
  metadata = OLD;
  hasProfile = true;
  mocks.execute.mockImplementation(async (_document, { id }: { id: string }) => ({ data: answer(id) }));
  fetchMock.mockImplementation(async (_url, init) =>
    Response.json({ data: answer(JSON.parse(String(init?.body)).variables.id) }),
  );
  vi.stubGlobal("fetch", fetchMock);
  // The connect button shows the user on every page.
  unsubscribe = new QueryObserver(client, userQueryOptions(testAddress)).subscribe(() => {});
  await vi.advanceTimersByTimeAsync(0);
});

afterEach(async () => {
  // Let a wait of this test run out before the next one starts.
  await vi.advanceTimersByTimeAsync(120_000);
  unsubscribe();
  client.clear();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("after a profile is saved", () => {
  it("shows the new profile at once and keeps it until the subgraph has it", async () => {
    const succeed = await save(NEW);
    expect(shown()).toMatchObject(OLD);

    metadata = null;
    await succeed();
    expect(shown()).toMatchObject(NEW);
    const whilePending = shown();

    await vi.advanceTimersByTimeAsync(20_000);
    expect(shown()).toMatchObject(NEW);

    metadata = NEW;
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await vi.advanceTimersByTimeAsync(5_000);
    // The same object: nothing on the page changes when the file arrives.
    expect(shown()).toBe(whilePending);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["users"] });

    const asked = fetchMock.mock.calls.length;
    expect(asked).toBeLessThanOrEqual(8);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetchMock).toHaveBeenCalledTimes(asked);
  });

  it("asks once when the subgraph already has the metadata", async () => {
    const succeed = await save(NEW);
    metadata = NEW;
    await succeed();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(shown()).toEqual(hydrateMetadata(answer().user));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shows the profile's id as soon as a new profile is indexed", async () => {
    hasProfile = false;
    metadata = null;
    await client.invalidateQueries({ queryKey: ["user"] });
    const succeed = await save(NEW);
    hasProfile = true;
    await succeed();
    expect(shown()).toMatchObject({ ...NEW, profile: { id: "7" } });
  });

  it("has a new member's profile before the success, and waits a second to ask again", async () => {
    hasProfile = false;
    metadata = null;
    await client.invalidateQueries({ queryKey: ["user"] });
    const succeed = await save(NEW);
    hasProfile = true;
    // The server is busy for whoever asks after the success.
    fetchMock.mockResolvedValueOnce(
      Response.json({ errors: [] }, { status: 503, headers: { "retry-after": "30" } }),
    );
    await succeed();
    expect(shown()).toMatchObject({ ...NEW, profile: { id: "7" } });
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(shown()).toMatchObject({ ...NEW, profile: { id: "7" } });
  });

  it("asks at once for a new member whom the subgraph did not have yet", async () => {
    mocks.execute.mockResolvedValue({ data: { user: null } });
    await client.invalidateQueries({ queryKey: ["user"] });
    const succeed = await save(NEW);
    metadata = null;
    await succeed();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(shown()).toMatchObject({ ...NEW, profile: { id: "7" } });
  });

  it("keeps the new profile when something else refetches the user", async () => {
    const succeed = await save(NEW);
    metadata = null;
    await succeed();
    const seen: unknown[] = [];
    const stop = client.getQueryCache().subscribe(() => seen.push(shown()?.name));

    await vi.advanceTimersByTimeAsync(12_000);
    await client.invalidateQueries({ queryKey: ["user", testAddress] });
    expect(shown()).toMatchObject(NEW);
    // The minute is over, the file still not read.
    await vi.advanceTimersByTimeAsync(60_000);
    await client.invalidateQueries({ queryKey: ["user", testAddress] });
    expect(shown()).toMatchObject(NEW);
    stop();
    expect(new Set(seen)).toEqual(new Set([NEW.name]));
  });

  it("shows a later profile from elsewhere once the wait is over", async () => {
    const succeed = await save(NEW);
    metadata = NEW;
    await succeed();
    metadata = { ...NEW, name: "Changed elsewhere" };
    await client.invalidateQueries({ queryKey: ["user", testAddress] });
    expect(shown()).toMatchObject(metadata);
  });

  it("does not bring back a removed picture from a subgraph that lags", async () => {
    const succeed = await save({ ...OLD, imageUrl: null });
    await succeed();
    expect(shown()).toMatchObject({ ...OLD, imageUrl: null });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(shown()).toMatchObject({ ...OLD, imageUrl: null });

    metadata = { ...OLD, imageUrl: null } as unknown as Metadata;
    await vi.advanceTimersByTimeAsync(5_000);
    const asked = fetchMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetchMock).toHaveBeenCalledTimes(asked);
    expect(shown()).toMatchObject({ ...OLD, imageUrl: null });
  });

  it("gives up after a minute and keeps showing what was saved", async () => {
    const succeed = await save(NEW);
    metadata = null;
    await succeed();
    await vi.advanceTimersByTimeAsync(60_000);
    const asked = fetchMock.mock.calls.length;
    expect(asked).toBeLessThanOrEqual(14);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(asked);
    expect(shown()).toMatchObject(NEW);
  });

  it("does not go back to the old metadata of a subgraph that lags", async () => {
    const succeed = await save(NEW);
    await succeed();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(shown()).toMatchObject(NEW);
  });

  it("waits as long as Retry-After asks", async () => {
    const succeed = await save(NEW);
    metadata = NEW;
    fetchMock.mockResolvedValueOnce(
      Response.json({ errors: [] }, { status: 429, headers: { "retry-after": "30" } }),
    );
    await succeed();
    await vi.advanceTimersByTimeAsync(29_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("ends for a save that changed nothing", async () => {
    const succeed = await save(OLD);
    metadata = null;
    await succeed();
    expect(shown()).toMatchObject(OLD);
    metadata = OLD;
    await vi.advanceTimersByTimeAsync(5_000);
    const asked = fetchMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetchMock).toHaveBeenCalledTimes(asked);
  });

  it("ends for a removed picture that /api/graphql fills in again", async () => {
    const succeed = await save({ ...NEW, imageUrl: null });
    metadata = { ...NEW, imageUrl: OLD.imageUrl };
    await succeed();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("lets a second save replace the first", async () => {
    metadata = null;
    await (await save(NEW))();
    await vi.advanceTimersByTimeAsync(4_000);
    const second = { ...NEW, name: "Newer name" };
    const secondSucceeds = await save(second);
    await secondSucceeds();
    expect(shown()).toMatchObject(second);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(shown()).toMatchObject(second);
    metadata = second;
    await vi.advanceTimersByTimeAsync(5_000);
    const asked = fetchMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetchMock).toHaveBeenCalledTimes(asked);
  });

  it("keeps the profile with the account that saved it", async () => {
    const succeed = await save(NEW);
    mocks.account = OTHER;
    await client.fetchQuery(userQueryOptions(OTHER));
    runHookBody();
    metadata = null;
    await succeed();
    expect(shown()).toMatchObject(NEW);
    expect(shown(OTHER)).toMatchObject(OLD);
  });
});
