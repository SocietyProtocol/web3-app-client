import type { SnapshotSpaceConfig, SnapshotSpaceKey } from "@/lib/snapshot/types";

export interface SnapshotEndpointOverrides {
  hubUrl?: string;
  sequencerUrl?: string;
}

// Snapshot addresses a space as "<network>:<id>" in the link fragment:
// "s" is the main hub (hub.snapshot.org), "s-tn" the testnet hub
// (testnet.hub.snapshot.org), as in https://testnet.snapshot.box/#/s-tn:<id>.
const SPACE_LINK = /#\/(s|s-tn):([^/]*)/;

export type SnapshotSpaceNetwork = "s" | "s-tn";

const MAIN_HUB_GRAPHQL_URL = "https://hub.snapshot.org/graphql";
const MAIN_SEQUENCER_URL = "https://seq.snapshot.org/";
const TESTNET_HUB_GRAPHQL_URL = "https://testnet.hub.snapshot.org/graphql";
const TESTNET_SEQUENCER_URL = "https://testnet.seq.snapshot.org/";

/**
 * Network prefix and space id from a Snapshot link such as
 * https://snapshot.box/#/s:society.eth or
 * https://testnet.snapshot.box/#/s-tn:society-test.eth. The id is the text
 * after "#/s:" or "#/s-tn:" up to the next "/" or the end. Only normalized
 * (lowercase, no whitespace) ids are accepted, because the hub and the
 * sequencer compare space ids as given.
 */
export function parseSnapshotSpaceLink(
  linkUrl: string | undefined,
): { network: SnapshotSpaceNetwork; spaceId: string } | undefined {
  if (!linkUrl) return undefined;
  const match = SPACE_LINK.exec(linkUrl);
  if (match === null) return undefined;
  const network = match[1] as SnapshotSpaceNetwork;
  const id = match[2];
  if (id === "" || /\s/.test(id) || id !== id.toLowerCase()) return undefined;
  return { network, spaceId: id };
}

/** Space id from a Snapshot link; see parseSnapshotSpaceLink. */
export function parseSnapshotSpaceId(
  linkUrl: string | undefined,
): string | undefined {
  return parseSnapshotSpaceLink(linkUrl)?.spaceId;
}

/**
 * True for https URLs, and for http only on localhost / 127.0.0.1.
 * URLs with a username or password are rejected.
 */
export function isSafeEndpoint(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.username !== "" || parsed.password !== "") return false;
  if (parsed.protocol === "https:") return true;
  return (
    parsed.protocol === "http:" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
  );
}

// An empty or whitespace-only override counts as unset.
function presentOverride(value: string | undefined): string | undefined {
  return value === undefined || value.trim() === "" ? undefined : value;
}

/**
 * Hub GraphQL and sequencer URLs for a space link. Defaults follow the link:
 * an "s-tn:" space or a "testnet." host uses the testnet hub and sequencer,
 * anything else the main ones. An override that is set but not safe disables the space
 * (returns undefined) instead of falling back to the default. Never throws.
 */
export function snapshotEndpoints(
  linkUrl: string,
  overrides: SnapshotEndpointOverrides,
): { hubGraphqlUrl: string; sequencerUrl: string } | undefined {
  const space = parseSnapshotSpaceLink(linkUrl);
  if (space === undefined) return undefined;
  let link: URL;
  try {
    link = new URL(linkUrl);
  } catch {
    return undefined;
  }
  const testnet =
    space.network === "s-tn" || link.hostname.startsWith("testnet.");
  let hubGraphqlUrl = testnet ? TESTNET_HUB_GRAPHQL_URL : MAIN_HUB_GRAPHQL_URL;
  let sequencerUrl = testnet ? TESTNET_SEQUENCER_URL : MAIN_SEQUENCER_URL;

  const hubOverride = presentOverride(overrides.hubUrl);
  if (hubOverride !== undefined) {
    if (!isSafeEndpoint(hubOverride)) return undefined;
    hubGraphqlUrl = new URL("/graphql", hubOverride).toString();
  }
  const sequencerOverride = presentOverride(overrides.sequencerUrl);
  if (sequencerOverride !== undefined) {
    if (!isSafeEndpoint(sequencerOverride)) return undefined;
    sequencerUrl = sequencerOverride;
  }
  return { hubGraphqlUrl, sequencerUrl };
}

/**
 * Full config for one space, or undefined when the link is missing, has no
 * usable space id, or an endpoint override is invalid.
 */
export function snapshotSpaceConfig(
  key: SnapshotSpaceKey,
  linkUrl: string | undefined,
  overrides: SnapshotEndpointOverrides,
): SnapshotSpaceConfig | undefined {
  if (linkUrl === undefined) return undefined;
  const spaceId = parseSnapshotSpaceId(linkUrl);
  if (spaceId === undefined) return undefined;
  const endpoints = snapshotEndpoints(linkUrl, overrides);
  if (endpoints === undefined) return undefined;
  return {
    key,
    spaceId,
    linkUrl,
    linkOrigin: new URL(linkUrl).origin,
    hubGraphqlUrl: endpoints.hubGraphqlUrl,
    sequencerUrl: endpoints.sequencerUrl,
  };
}

/**
 * Proposal page on the Snapshot host of the space link, with the link's
 * network prefix ("s:" or "s-tn:").
 */
export function snapshotProposalUrl(
  cfg: SnapshotSpaceConfig,
  proposalId: string,
): string {
  const network = parseSnapshotSpaceLink(cfg.linkUrl)?.network ?? "s";
  return `${cfg.linkOrigin}/#/${network}:${cfg.spaceId}/proposal/${proposalId}`;
}
