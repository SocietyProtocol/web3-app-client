import { randomBytes } from "node:crypto";
import type { Page, Route } from "@playwright/test";
import type { HubProposal, HubSpace, HubVote, VoteEnvelope } from "../../../src/lib/snapshot/types";

/**
 * Fake Snapshot hub and sequencer for one page, installed with page.route.
 *
 * The tested build points both at hosts that do not exist
 * (NEXT_PUBLIC_SNAPSHOT_HUB_URL and NEXT_PUBLIC_SNAPSHOT_SEQUENCER_URL in
 * APP_BUILD_ENV, e2e/support/stack/config.mjs). Without this fake the
 * hermetic network rules abort those requests and record them in
 * network.blocked; with it they are answered here, and every vote the page
 * POSTs to the sequencer is kept in `envelopes`. Nothing reaches the real
 * hub or sequencer.
 *
 * The hub answers by GraphQL operation name (src/lib/snapshot/hub.ts):
 * SnapshotSpace, SnapshotProposals, SnapshotVp and SnapshotVote. A vote the
 * sequencer accepted is listed by SnapshotVote from then on, like the real
 * hub after it has indexed it.
 */

/** The hub URLs of the tested build (APP_BUILD_ENV). */
export const SNAPSHOT_HUB_GRAPHQL = "https://hub.snapshot.invalid/graphql";
export const SNAPSHOT_SEQUENCER = "https://seq.snapshot.invalid/";

/** The governance space of the tested build (NEXT_PUBLIC_SNAPSHOT_URL, "#/s:<id>"). */
export const E2E_SPACE_ID = "e2e-society.eth";
/** The SPEC space of the tested build (NEXT_PUBLIC_SNAPSHOT_SPEC_URL). */
export const E2E_SPEC_SPACE_ID = "e2e-spec.eth";
/** Where the app's links to a space and its proposals go. */
export const SNAPSHOT_LINK_ORIGIN = "https://snapshot.invalid";

const SEPOLIA_NETWORK = "11155111";

export type SequencerAnswer = { status: number; json: unknown };

export type SnapshotFakeOptions = {
  /** The governance space, or null for a hub that does not know it. The SPEC space is always unknown. */
  space: HubSpace | null;
  proposals: HubProposal[];
  /** Voting power of a voter on a proposal. The voter is lowercased. */
  vp: (voter: string, proposalId: string) => number;
  /** Votes the hub already has, by proposal id. */
  votes?: Record<string, HubVote[]>;
  /** How the sequencer answers a POSTed vote. Default: 200 with a receipt. */
  sequencer?: (body: VoteEnvelope) => SequencerAnswer;
};

export type HubRequest = { operationName: string; variables: Record<string, unknown> };

export type SnapshotFake = {
  /** Every body POSTed to the sequencer, accepted or not, in order. */
  envelopes: VoteEnvelope[];
  /** The ones the sequencer answered with a 2xx. */
  accepted: VoteEnvelope[];
  /** Every hub query, in order. */
  hubRequests: HubRequest[];
  /**
   * The fake's answers. A test may change them between page loads: vp is
   * cached by the page for the whole visit, so reload after changing it.
   */
  options: SnapshotFakeOptions;
};

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "accept, content-type",
};

const randomHex = (bytes: number) => `0x${randomBytes(bytes).toString("hex")}`;

/** A random proposal id, like the hub's: 0x and 64 hex digits. */
export const randomProposalId = () => randomHex(32);

/** The governance space as the hub returns it: Sepolia, single-choice voting. */
export function snapshotSpace(overrides: Partial<HubSpace> = {}): HubSpace {
  return {
    id: E2E_SPACE_ID,
    name: "E2E Society",
    network: SEPOLIA_NETWORK,
    voting: { privacy: null, type: "basic" },
    ...overrides,
  };
}

/** An active For / Against / Abstain proposal on Sepolia, open for a week. */
export function snapshotProposal(overrides: Partial<HubProposal> = {}): HubProposal {
  const now = Math.floor(Date.now() / 1000);
  return {
    id: randomProposalId(),
    title: `E2E proposal ${randomBytes(3).toString("hex")}`,
    start: now - 3600,
    end: now + 7 * 24 * 3600,
    snapshot: "1",
    state: "active",
    type: "basic",
    privacy: "",
    choices: ["For", "Against", "Abstain"],
    scores: [0, 0, 0],
    scores_total: 0,
    scores_state: "pending",
    votes: 0,
    network: SEPOLIA_NETWORK,
    author: "0x0000000000000000000000000000000000000001",
    created: now - 3600,
    ...overrides,
  };
}

async function json(route: Route, status: number, body: unknown) {
  await route.fulfill({
    status,
    headers: { ...CORS, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function installSnapshotFake(page: Page, options: SnapshotFakeOptions): Promise<SnapshotFake> {
  const fake: SnapshotFake = { envelopes: [], accepted: [], hubRequests: [], options };
  const votes = new Map<string, HubVote[]>(Object.entries(options.votes ?? {}));

  await page.route(SNAPSHOT_HUB_GRAPHQL, async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.fulfill({ status: 204, headers: CORS });
    const body = (request.postDataJSON() ?? {}) as Partial<HubRequest>;
    const operationName = String(body.operationName ?? "");
    const variables = body.variables ?? {};
    fake.hubRequests.push({ operationName, variables });
    const { space, proposals, vp } = fake.options;

    switch (operationName) {
      case "SnapshotSpace":
        return json(route, 200, { data: { space: space && variables.id === space.id ? space : null } });
      case "SnapshotProposals":
        return json(route, 200, {
          data: { proposals: space && variables.space === space.id ? proposals : [] },
        });
      case "SnapshotVp": {
        const voter = String(variables.voter).toLowerCase();
        return json(route, 200, {
          data: { vp: { vp: vp(voter, String(variables.proposal)), vp_state: "final" } },
        });
      }
      case "SnapshotVote": {
        const voter = String(variables.voter).toLowerCase();
        const list = (votes.get(String(variables.proposal)) ?? []).filter(
          (vote) => vote.voter.toLowerCase() === voter,
        );
        return json(route, 200, { data: { votes: list.slice(0, 1) } });
      }
      default:
        return json(route, 400, { errors: [{ message: `e2e hub fake: unknown operation "${operationName}"` }] });
    }
  });

  await page.route(SNAPSHOT_SEQUENCER, async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.fulfill({ status: 204, headers: CORS });
    const envelope = request.postDataJSON() as VoteEnvelope;
    fake.envelopes.push(envelope);
    const answer = fake.options.sequencer?.(envelope) ?? {
      status: 200,
      json: { id: randomHex(32), ipfs: "bafy-test", relayer: {} },
    };
    if (answer.status >= 200 && answer.status < 300) {
      fake.accepted.push(envelope);
      const { message } = envelope.data;
      const vote: HubVote = {
        id: randomHex(32),
        voter: envelope.address,
        created: message.timestamp,
        choice: message.choice,
        vp: fake.options.vp(envelope.address.toLowerCase(), message.proposal),
      };
      const others = (votes.get(message.proposal) ?? []).filter(
        (existing) => existing.voter.toLowerCase() !== envelope.address.toLowerCase(),
      );
      votes.set(message.proposal, [vote, ...others]);
    }
    return json(route, answer.status, answer.json);
  });

  return fake;
}
