import { describe, expect, it, vi } from "vitest";
import type { Address } from "viem";
import {
  PROPOSALS_QUERY,
  SPACE_QUERY,
  SnapshotHubError,
  VOTE_QUERY,
  VP_QUERY,
  fetchSnapshotProposals,
  fetchSnapshotSpace,
  fetchSnapshotVote,
  fetchSnapshotVp,
  hubQuery,
} from "./hub";
import type { HubProposal, SnapshotSpaceConfig } from "./types";

const cfg: SnapshotSpaceConfig = {
  key: "governance",
  spaceId: "e2e-society.eth",
  linkUrl: "https://snapshot.invalid/#/s:e2e-society.eth",
  linkOrigin: "https://snapshot.invalid",
  hubGraphqlUrl: "https://hub.snapshot.invalid/graphql",
  sequencerUrl: "https://seq.snapshot.invalid/",
};

const VOTER = "0x1111111111111111111111111111111111111111" as Address;
const PROPOSAL_ID = `0x${"ab".repeat(32)}`;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type FetchMock = ReturnType<typeof vi.fn> & typeof fetch;

// vitest 1.x types vi.fn by argument tuple, so the mock is cast to fetch's
// signature while keeping access to mock.calls.
function fetchMock(impl: () => Promise<Response>): FetchMock {
  return vi.fn(impl) as unknown as FetchMock;
}

function stubFetch(body: unknown, status = 200): FetchMock {
  return fetchMock(async () => jsonResponse(body, status));
}

interface SentRequest {
  url: string;
  init: RequestInit;
  body: { operationName: string; query: string; variables: Record<string, unknown> };
}

function sent(fetchImpl: FetchMock, call = 0): SentRequest {
  const [url, init] = fetchImpl.mock.calls[call] as [string, RequestInit];
  return { url, init, body: JSON.parse(init.body as string) };
}

describe("query constants", () => {
  it("name the operations the e2e fake dispatches on", () => {
    expect(SPACE_QUERY).toMatch(/^query SnapshotSpace\(/);
    expect(PROPOSALS_QUERY).toMatch(/^query SnapshotProposals\(/);
    expect(VP_QUERY).toMatch(/^query SnapshotVp\(/);
    expect(VOTE_QUERY).toMatch(/^query SnapshotVote\(/);
  });

  it("select every HubProposal field", () => {
    for (const field of [
      "id", "title", "start", "end", "snapshot", "state", "type", "privacy",
      "choices", "scores", "scores_total", "scores_state", "votes", "network",
      "author", "created",
    ]) {
      expect(PROPOSALS_QUERY).toMatch(new RegExp(`\\b${field}\\b`));
    }
  });
});

describe("hubQuery", () => {
  it("POSTs operationName, query and variables as JSON", async () => {
    const f = stubFetch({ data: { ok: true } });
    const out = await hubQuery<{ ok: boolean }>(
      "https://hub.example/graphql",
      "Op",
      "query Op { ok }",
      { a: 1 },
      f,
    );
    expect(out).toEqual({ ok: true });
    const req = sent(f);
    expect(req.url).toBe("https://hub.example/graphql");
    expect(req.init.method).toBe("POST");
    expect(req.init.headers).toMatchObject({
      Accept: "application/json",
      "Content-Type": "application/json",
    });
    expect(req.body).toEqual({
      operationName: "Op",
      query: "query Op { ok }",
      variables: { a: 1 },
    });
  });

  it("throws SnapshotHubError with the status on non-2xx", async () => {
    const f = stubFetch({ error: "nope" }, 429);
    const err = await hubQuery("https://h/graphql", "Op", "q", {}, f).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(SnapshotHubError);
    expect((err as SnapshotHubError).status).toBe(429);
    expect((err as SnapshotHubError).message).toBe("Snapshot hub HTTP 429");
    expect((err as SnapshotHubError).name).toBe("SnapshotHubError");
  });

  it("throws the first GraphQL error message", async () => {
    const f = stubFetch({
      data: null,
      errors: [{ message: "invalid space" }, { message: "second" }],
    });
    const err = await hubQuery("https://h/graphql", "Op", "q", {}, f).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(SnapshotHubError);
    expect((err as SnapshotHubError).message).toBe("invalid space");
    expect((err as SnapshotHubError).status).toBeUndefined();
  });

  it("ignores an empty errors array", async () => {
    const f = stubFetch({ data: { x: 1 }, errors: [] });
    await expect(hubQuery("https://h/graphql", "Op", "q", {}, f)).resolves.toEqual({ x: 1 });
  });

  it("wraps network failures", async () => {
    const f = fetchMock(async () => {
      throw new TypeError("Failed to fetch");
    });
    const err = await hubQuery("https://h/graphql", "Op", "q", {}, f).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(SnapshotHubError);
    expect((err as Error).message).toContain("Failed to fetch");
  });

  it("wraps invalid JSON bodies", async () => {
    const f = fetchMock(
      async () => new Response("<html>oops</html>", { status: 200 }),
    );
    await expect(
      hubQuery("https://h/graphql", "Op", "q", {}, f),
    ).rejects.toBeInstanceOf(SnapshotHubError);
  });

  it("uses globalThis.fetch when no fetchImpl is given", async () => {
    const f = stubFetch({ data: { y: 2 } });
    vi.stubGlobal("fetch", f);
    try {
      await expect(hubQuery("https://h/graphql", "Op", "q", {})).resolves.toEqual({ y: 2 });
      expect(f).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("fetchSnapshotSpace", () => {
  it("sends SnapshotSpace with the space id to cfg.hubGraphqlUrl", async () => {
    const space = {
      id: "e2e-society.eth",
      name: "Society",
      network: "11155111",
      voting: { privacy: "", type: "basic" },
    };
    const f = stubFetch({ data: { space } });
    await expect(fetchSnapshotSpace(cfg, f)).resolves.toEqual(space);
    const req = sent(f);
    expect(req.url).toBe(cfg.hubGraphqlUrl);
    expect(req.body).toEqual({
      operationName: "SnapshotSpace",
      query: SPACE_QUERY,
      variables: { id: "e2e-society.eth" },
    });
  });

  it("resolves null when the space does not exist", async () => {
    await expect(fetchSnapshotSpace(cfg, stubFetch({ data: { space: null } }))).resolves.toBeNull();
    await expect(fetchSnapshotSpace(cfg, stubFetch({ data: null }))).resolves.toBeNull();
  });
});

describe("fetchSnapshotProposals", () => {
  const proposal: HubProposal = {
    id: PROPOSAL_ID,
    title: "Test",
    start: 1,
    end: 2,
    snapshot: "123",
    state: "active",
    type: "basic",
    privacy: "",
    choices: ["For", "Against", "Abstain"],
    scores: [0, 0, 0],
    scores_total: 0,
    scores_state: "pending",
    votes: 0,
    network: "11155111",
    author: VOTER,
    created: 1,
  };

  it("sends SnapshotProposals with space and default first=10", async () => {
    const f = stubFetch({ data: { proposals: [proposal] } });
    await expect(fetchSnapshotProposals(cfg, undefined, f)).resolves.toEqual([proposal]);
    const req = sent(f);
    expect(req.url).toBe(cfg.hubGraphqlUrl);
    expect(req.body).toEqual({
      operationName: "SnapshotProposals",
      query: PROPOSALS_QUERY,
      variables: { space: "e2e-society.eth", first: 10 },
    });
  });

  it("passes a custom first", async () => {
    const f = stubFetch({ data: { proposals: [] } });
    await fetchSnapshotProposals(cfg, 3, f);
    expect(sent(f).body.variables).toEqual({ space: "e2e-society.eth", first: 3 });
  });

  it("returns [] when proposals is missing or null", async () => {
    await expect(fetchSnapshotProposals(cfg, 10, stubFetch({ data: { proposals: null } }))).resolves.toEqual([]);
    await expect(fetchSnapshotProposals(cfg, 10, stubFetch({ data: {} }))).resolves.toEqual([]);
  });

  it("propagates GraphQL errors", async () => {
    await expect(
      fetchSnapshotProposals(cfg, 10, stubFetch({ errors: [{ message: "boom" }] })),
    ).rejects.toThrow("boom");
  });
});

describe("fetchSnapshotVp", () => {
  it("sends SnapshotVp with voter, space and proposal", async () => {
    const f = stubFetch({ data: { vp: { vp: 1, vp_state: "final" } } });
    await expect(fetchSnapshotVp(cfg, VOTER, PROPOSAL_ID, f)).resolves.toEqual({
      vp: 1,
      vp_state: "final",
    });
    const req = sent(f);
    expect(req.url).toBe(cfg.hubGraphqlUrl);
    expect(req.body).toEqual({
      operationName: "SnapshotVp",
      query: VP_QUERY,
      variables: { voter: VOTER, space: "e2e-society.eth", proposal: PROPOSAL_ID },
    });
  });

  it("returns zero power when vp is null", async () => {
    await expect(
      fetchSnapshotVp(cfg, VOTER, PROPOSAL_ID, stubFetch({ data: { vp: null } })),
    ).resolves.toEqual({ vp: 0, vp_state: "" });
  });

  it("throws with status on a non-2xx response", async () => {
    const err = await fetchSnapshotVp(cfg, VOTER, PROPOSAL_ID, stubFetch({}, 503)).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(SnapshotHubError);
    expect((err as SnapshotHubError).status).toBe(503);
  });
});

describe("fetchSnapshotVote", () => {
  it("sends SnapshotVote with voter and proposal", async () => {
    const vote = { id: "0xvote", voter: VOTER, created: 5, choice: 1, vp: 1 };
    const f = stubFetch({ data: { votes: [vote] } });
    await expect(fetchSnapshotVote(cfg, VOTER, PROPOSAL_ID, f)).resolves.toEqual(vote);
    const req = sent(f);
    expect(req.url).toBe(cfg.hubGraphqlUrl);
    expect(req.body).toEqual({
      operationName: "SnapshotVote",
      query: VOTE_QUERY,
      variables: { voter: VOTER, proposal: PROPOSAL_ID },
    });
  });

  it("returns null for an empty or missing votes array", async () => {
    await expect(
      fetchSnapshotVote(cfg, VOTER, PROPOSAL_ID, stubFetch({ data: { votes: [] } })),
    ).resolves.toBeNull();
    await expect(
      fetchSnapshotVote(cfg, VOTER, PROPOSAL_ID, stubFetch({ data: { votes: null } })),
    ).resolves.toBeNull();
  });
});
