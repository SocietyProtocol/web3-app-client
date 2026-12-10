import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { environmentManager, focusManager, QueryClient, QueryObserver } from "@tanstack/react-query";

const hub = vi.hoisted(() => ({
  fetchSnapshotSpace: vi.fn(),
  fetchSnapshotProposals: vi.fn(),
  fetchSnapshotVp: vi.fn(),
  fetchSnapshotVote: vi.fn(),
}));
vi.mock("@/lib/snapshot/hub", () => hub);

import {
  PROPOSAL_STATE_GRACE_MS,
  PROPOSAL_STATE_RETRY_MS,
  PROPOSAL_STATE_RETRY_WINDOW_MS,
  proposalsOutdated,
  proposalsRefetchMs,
  snapshotProposalsQueryOptions,
  snapshotSpaceQueryOptions,
  snapshotVoteQueryOptions,
  snapshotVpQueryOptions,
} from "./snapshotQuery";
import { snapshotProposalsKey, snapshotSpaceKey, snapshotVoteKey, snapshotVpKey } from "./queryKeys";
import type { SnapshotSpaceConfig } from "@/lib/snapshot/types";

const cfg: SnapshotSpaceConfig = {
  key: "governance",
  spaceId: "e2e-society.eth",
  linkUrl: "https://snapshot.invalid/#/s:e2e-society.eth",
  linkOrigin: "https://snapshot.invalid",
  hubGraphqlUrl: "https://hub.snapshot.invalid/graphql",
  sequencerUrl: "https://seq.snapshot.invalid/",
};
const VOTER = "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01" as const;
const PROPOSAL = "0x" + "ab".repeat(32);

describe("Snapshot query keys", () => {
  it("are namespaced by space and lowercase the voter", () => {
    expect(snapshotSpaceKey("s.eth")).toEqual(["snapshot", "space", "s.eth"]);
    expect(snapshotProposalsKey("s.eth")).toEqual(["snapshot", "proposals", "s.eth"]);
    expect(snapshotVpKey("s.eth", "p", VOTER)).toEqual(["snapshot", "vp", "s.eth", "p", VOTER.toLowerCase()]);
    expect(snapshotVoteKey("s.eth", "p", VOTER)).toEqual(["snapshot", "vote", "s.eth", "p", VOTER.toLowerCase()]);
    expect(snapshotVoteKey("s.eth", "p")).toEqual(["snapshot", "vote", "s.eth", "p", undefined]);
  });
});

describe("Snapshot query options", () => {
  it("set the stale times, a single retry and no refetch on focus", () => {
    expect(snapshotProposalsQueryOptions(cfg).staleTime).toBe(60_000);
    expect(snapshotProposalsQueryOptions(cfg).retry).toBe(1);
    const all = [
      [snapshotSpaceQueryOptions(cfg), 5 * 60_000],
      [snapshotVpQueryOptions(cfg, PROPOSAL, VOTER, true), Infinity],
      [snapshotVoteQueryOptions(cfg, PROPOSAL, VOTER), 30_000],
    ] as const;
    for (const [options, staleTime] of all) {
      expect(options.staleTime).toBe(staleTime);
      expect(options.retry).toBe(1);
      expect(options.refetchOnWindowFocus).toBe(false);
    }
  });

  it("are disabled without a space config or voter", () => {
    expect(snapshotSpaceQueryOptions(undefined).enabled).toBe(false);
    expect(snapshotProposalsQueryOptions(undefined).enabled).toBe(false);
    expect(snapshotVpQueryOptions(cfg, PROPOSAL, undefined, true).enabled).toBe(false);
    expect(snapshotVpQueryOptions(cfg, PROPOSAL, VOTER, false).enabled).toBe(false);
    expect(snapshotVoteQueryOptions(cfg, PROPOSAL, undefined).enabled).toBe(false);
    expect(snapshotSpaceQueryOptions(cfg).enabled).toBe(true);
  });
});

describe("proposalsRefetchMs", () => {
  const NOW = 1_000_000_000_000;
  const sec = (ms: number) => ms / 1000;
  const p = (state: string, start: number, end: number) => ({ state, start: sec(start), end: sec(end) });

  it("is false with no list, no proposals or only closed ones", () => {
    expect(proposalsRefetchMs(undefined, NOW)).toBe(false);
    expect(proposalsRefetchMs([], NOW)).toBe(false);
    expect(proposalsRefetchMs([p("closed", NOW - 20_000, NOW - 10_000)], NOW)).toBe(false);
  });

  it("waits for the start of a pending proposal and the end of an active one", () => {
    expect(proposalsRefetchMs([p("pending", NOW + 60_000, NOW + 120_000)], NOW)).toBe(
      60_000 + PROPOSAL_STATE_GRACE_MS,
    );
    expect(proposalsRefetchMs([p("active", NOW - 60_000, NOW + 30_000)], NOW)).toBe(
      30_000 + PROPOSAL_STATE_GRACE_MS,
    );
  });

  it("takes the earliest change across proposals", () => {
    const list = [
      p("active", NOW - 60_000, NOW + 90_000),
      p("pending", NOW + 10_000, NOW + 200_000),
      p("closed", NOW - 90_000, NOW - 1_000),
    ];
    expect(proposalsRefetchMs(list, NOW)).toBe(10_000 + PROPOSAL_STATE_GRACE_MS);
  });

  it("caps a far change at one hour", () => {
    expect(proposalsRefetchMs([p("pending", NOW + 7 * 86_400_000, NOW + 8 * 86_400_000)], NOW)).toBe(
      60 * 60_000,
    );
  });

  it("retries a passed change for a while, then gives up", () => {
    expect(proposalsRefetchMs([p("pending", NOW - 5_000, NOW + 60_000)], NOW)).toBe(PROPOSAL_STATE_RETRY_MS);
    expect(proposalsRefetchMs([p("active", NOW - 60_000, NOW - 5_000)], NOW)).toBe(PROPOSAL_STATE_RETRY_MS);
    expect(
      proposalsRefetchMs([p("active", NOW - 600_000, NOW - PROPOSAL_STATE_RETRY_WINDOW_MS - 1)], NOW),
    ).toBe(false);
  });

  it("proposalsOutdated is true once a start or end time has passed", () => {
    expect(proposalsOutdated(undefined, NOW)).toBe(false);
    expect(proposalsOutdated([p("pending", NOW + 1, NOW + 2)], NOW)).toBe(false);
    expect(proposalsOutdated([p("pending", NOW, NOW + 2)], NOW)).toBe(true);
    expect(proposalsOutdated([p("active", NOW - 10, NOW - 1)], NOW)).toBe(true);
    expect(proposalsOutdated([p("closed", NOW - 10, NOW - 1)], NOW)).toBe(false);
  });
});

describe("Snapshot queries do not refetch when the tab regains focus", () => {
  let client: QueryClient;
  let unsubscribe: (() => void) | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    client = new QueryClient();
    client.mount();
    hub.fetchSnapshotProposals.mockResolvedValue([]);
  });
  afterEach(() => {
    unsubscribe?.();
    client.unmount();
    client.clear();
    focusManager.setFocused(undefined);
  });

  it("proposals", async () => {
    // staleTime 0 so only refetchOnWindowFocus can stop the refetch.
    const observer = new QueryObserver(client, { ...snapshotProposalsQueryOptions(cfg), staleTime: 0 });
    unsubscribe = observer.subscribe(() => {});
    await vi.waitFor(() => expect(observer.getCurrentResult().isSuccess).toBe(true));
    expect(hub.fetchSnapshotProposals).toHaveBeenCalledWith(cfg, 10);

    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await new Promise((r) => setTimeout(r, 0));

    expect(hub.fetchSnapshotProposals).toHaveBeenCalledTimes(1);
  });

  it("proposals, unless a start or end time has passed since they were read", async () => {
    const now = Math.floor(Date.now() / 1000);
    hub.fetchSnapshotProposals.mockResolvedValue([{ state: "pending", start: now - 1, end: now + 3600 }]);
    const observer = new QueryObserver(client, snapshotProposalsQueryOptions(cfg));
    unsubscribe = observer.subscribe(() => {});
    await vi.waitFor(() => expect(observer.getCurrentResult().isSuccess).toBe(true));

    focusManager.setFocused(false);
    focusManager.setFocused(true);

    await vi.waitFor(() => expect(hub.fetchSnapshotProposals).toHaveBeenCalledTimes(2));
  });
});

describe("The proposals list is read again when a proposal opens or closes", () => {
  let client: QueryClient;
  let unsubscribe: (() => void) | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    // Interval timers are only set in a browser; vitest runs in node.
    environmentManager.setIsServer(() => false);
    client = new QueryClient();
    client.mount();
  });
  afterEach(() => {
    unsubscribe?.();
    client.unmount();
    client.clear();
    environmentManager.setIsServer(() => typeof window === "undefined");
    vi.useRealTimers();
  });

  it("refetches after the start of a pending proposal", async () => {
    const now = Math.floor(Date.now() / 1000);
    hub.fetchSnapshotProposals
      .mockResolvedValueOnce([{ state: "pending", start: now + 60, end: now + 3600 }])
      .mockResolvedValue([{ state: "active", start: now + 60, end: now + 3600 }]);
    const observer = new QueryObserver(client, snapshotProposalsQueryOptions(cfg));
    unsubscribe = observer.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(hub.fetchSnapshotProposals).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(hub.fetchSnapshotProposals).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(PROPOSAL_STATE_GRACE_MS + 1_000);
    expect(hub.fetchSnapshotProposals).toHaveBeenCalledTimes(2);
    expect(observer.getCurrentResult().data?.[0].state).toBe("active");
  });
});
