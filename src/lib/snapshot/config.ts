import type { SnapshotSpaceConfig, SnapshotSpaceKey } from "@/lib/snapshot/types";

export interface SnapshotEndpointOverrides {
  hubUrl?: string;
  sequencerUrl?: string;
}

const SPACE_MARKER = "#/s:";

const MAIN_HUB_GRAPHQL_URL = "https://hub.snapshot.org/graphql";
const MAIN_SEQUENCER_URL = "https://seq.snapshot.org/";
const TESTNET_HUB_GRAPHQL_URL = "https://testnet.hub.snapshot.org/graphql";
const TESTNET_SEQUENCER_URL = "https://testnet.seq.snapshot.org/";

/**
 * Space id from a Snapshot link such as https://snapshot.box/#/s:society.eth.
 * Takes the text after "#/s:" up to the next "/" or the end. Only normalized
 * (lowercase, no whitespace) ids are accepted, because the hub and the
 * sequencer compare space ids as given.
 */
export function parseSnapshotSpaceId(
  linkUrl: string | undefined,
): string | undefined {
  if (!linkUrl) return undefined;
  const markerAt = linkUrl.indexOf(SPACE_MARKER);
  if (markerAt === -1) return undefined;
  const rest = linkUrl.slice(markerAt + SPACE_MARKER.length);
  const slashAt = rest.indexOf("/");
  const id = slashAt === -1 ? rest : rest.slice(0, slashAt);
  if (id === "" || /\s/.test(id) || id !== id.toLowerCase()) return undefined;
  return id;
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
 * Hub GraphQL and sequencer URLs for a space link. Defaults follow the link
 * host: a "testnet." host uses the testnet hub and sequencer, any other host
 * the main ones. An override that is set but not safe disables the space
 * (returns undefined) instead of falling back to the default. Never throws.
 */
export function snapshotEndpoints(
  linkUrl: string,
  overrides: SnapshotEndpointOverrides,
): { hubGraphqlUrl: string; sequencerUrl: string } | undefined {
  if (parseSnapshotSpaceId(linkUrl) === undefined) return undefined;
  let link: URL;
  try {
    link = new URL(linkUrl);
  } catch {
    return undefined;
  }
  const testnet = link.hostname.startsWith("testnet.");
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

export function snapshotProposalUrl(
  cfg: SnapshotSpaceConfig,
  proposalId: string,
): string {
  return `${cfg.linkOrigin}/#/s:${cfg.spaceId}/proposal/${proposalId}`;
}
