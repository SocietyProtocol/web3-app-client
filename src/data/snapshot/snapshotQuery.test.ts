import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { focusManager, QueryClient, QueryObserver } from "@tanstack/react-query";

const hub = vi.hoisted(() => ({
  fetchSnapshotSpace: vi.fn(),
  fetchSnapshotProposals: vi.fn(),
  fetchSnapshotVp: vi.fn(),
  fetchSnapshotVote: vi.fn(),
}));
vi.mock("@/lib/snapshot/hub", () => hub);

import {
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
    const all = [
      [snapshotSpaceQueryOptions(cfg), 5 * 60_000],
      [snapshotProposalsQueryOptions(cfg), 60_000],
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
});
