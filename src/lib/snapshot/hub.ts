import type { Address } from "viem";
import type {
  HubProposal,
  HubSpace,
  HubVote,
  HubVp,
  SnapshotSpaceConfig,
} from "@/lib/snapshot/types";

// Read-only client for the Snapshot hub GraphQL API. The operation names are
// fixed: the e2e hub fake dispatches on them.

export const SPACE_QUERY = `query SnapshotSpace($id: String!) { space(id: $id) { id name network voting { privacy type } } }`;

export const PROPOSALS_QUERY = `query SnapshotProposals($space: String!, $first: Int!) { proposals(first: $first, skip: 0, where: { space: $space }, orderBy: "created", orderDirection: desc) { id title start end snapshot state type privacy choices scores scores_total scores_state votes network author created } }`;

export const VP_QUERY = `query SnapshotVp($voter: String!, $space: String!, $proposal: String) { vp(voter: $voter, space: $space, proposal: $proposal) { vp vp_state } }`;

export const VOTE_QUERY = `query SnapshotVote($voter: String!, $proposal: String!) { votes(first: 1, where: { voter: $voter, proposal: $proposal }) { id voter created choice vp } }`;

export class SnapshotHubError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "SnapshotHubError";
    this.status = status;
  }
}

interface GraphqlResponse<T> {
  data?: T | null;
  errors?: { message?: string }[];
}

export async function hubQuery<T>(
  hubGraphqlUrl: string,
  operationName: string,
  query: string,
  variables: Record<string, unknown>,
  fetchImpl?: typeof fetch,
): Promise<T> {
  const doFetch = fetchImpl ?? globalThis.fetch;
  let res: Response;
  try {
    res = await doFetch(hubGraphqlUrl, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ operationName, query, variables }),
    });
  } catch (e) {
    throw new SnapshotHubError(
      `Snapshot hub request failed: ${e instanceof Error ? e.message : String(e)}`,
    );
  }

  if (!res.ok) {
    throw new SnapshotHubError(`Snapshot hub HTTP ${res.status}`, res.status);
  }

  let json: GraphqlResponse<T>;
  try {
    json = (await res.json()) as GraphqlResponse<T>;
  } catch (e) {
    throw new SnapshotHubError(
      `Snapshot hub returned invalid JSON: ${e instanceof Error ? e.message : String(e)}`,
      res.status,
    );
  }

  if (json === null || typeof json !== "object") {
    throw new SnapshotHubError("Snapshot hub returned an empty response");
  }
  if (Array.isArray(json.errors) && json.errors.length > 0) {
    throw new SnapshotHubError(
      json.errors[0]?.message || "Snapshot hub query failed",
    );
  }
  return json.data as T;
}

export async function fetchSnapshotSpace(
  cfg: SnapshotSpaceConfig,
  fetchImpl?: typeof fetch,
): Promise<HubSpace | null> {
  const data = await hubQuery<{ space?: HubSpace | null } | null>(
    cfg.hubGraphqlUrl,
    "SnapshotSpace",
    SPACE_QUERY,
    { id: cfg.spaceId },
    fetchImpl,
  );
  return data?.space ?? null;
}

export async function fetchSnapshotProposals(
  cfg: SnapshotSpaceConfig,
  first = 10,
  fetchImpl?: typeof fetch,
): Promise<HubProposal[]> {
  const data = await hubQuery<{ proposals?: HubProposal[] | null } | null>(
    cfg.hubGraphqlUrl,
    "SnapshotProposals",
    PROPOSALS_QUERY,
    { space: cfg.spaceId, first },
    fetchImpl,
  );
  return data?.proposals ?? [];
}

export async function fetchSnapshotVp(
  cfg: SnapshotSpaceConfig,
  voter: Address,
  proposalId: string,
  fetchImpl?: typeof fetch,
): Promise<HubVp> {
  const data = await hubQuery<{ vp?: HubVp | null } | null>(
    cfg.hubGraphqlUrl,
    "SnapshotVp",
    VP_QUERY,
    { voter, space: cfg.spaceId, proposal: proposalId },
    fetchImpl,
  );
  return data?.vp ?? { vp: 0, vp_state: "" };
}

export async function fetchSnapshotVote(
  cfg: SnapshotSpaceConfig,
  voter: Address,
  proposalId: string,
  fetchImpl?: typeof fetch,
): Promise<HubVote | null> {
  const data = await hubQuery<{ votes?: HubVote[] | null } | null>(
    cfg.hubGraphqlUrl,
    "SnapshotVote",
    VOTE_QUERY,
    { voter, proposal: proposalId },
    fetchImpl,
  );
  return data?.votes?.[0] ?? null;
}
