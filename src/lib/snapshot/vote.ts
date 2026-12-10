import { getAddress, hashTypedData, isHex, type Address, type Hex } from "viem";
import type { SnapshotVoteMessage, VoteEnvelope } from "@/lib/snapshot/types";

// Snapshot's EIP-712 domain for votes. It has no chainId: the space's network
// decides which chain the sequencer verifies the signature on.
export const SNAPSHOT_DOMAIN = { name: "snapshot", version: "0.1.4" } as const;

// The sequencer only accepts type sets whose sha256(JSON.stringify(types))
// is on its allow list, so field order and object shape must stay exactly
// like this. `from` is a string field, not an address.
export const VOTE_TYPES_UINT32 = {
  Vote: [
    { name: "from", type: "string" },
    { name: "space", type: "string" },
    { name: "timestamp", type: "uint64" },
    { name: "proposal", type: "string" },
    { name: "choice", type: "uint32" },
    { name: "reason", type: "string" },
    { name: "app", type: "string" },
    { name: "metadata", type: "string" },
  ],
} as const;

// Approval/ranked ballots. Kept for reference; the UI does not use it.
export const VOTE_TYPES_UINT32_ARRAY = {
  Vote: [
    { name: "from", type: "string" },
    { name: "space", type: "string" },
    { name: "timestamp", type: "uint64" },
    { name: "proposal", type: "string" },
    { name: "choice", type: "uint32[]" },
    { name: "reason", type: "string" },
    { name: "app", type: "string" },
    { name: "metadata", type: "string" },
  ],
} as const;

// Used for shutter proposals, where the choice is the encrypted 0x hex string.
export const VOTE_TYPES_STRING = {
  Vote: [
    { name: "from", type: "string" },
    { name: "space", type: "string" },
    { name: "timestamp", type: "uint64" },
    { name: "proposal", type: "string" },
    { name: "choice", type: "string" },
    { name: "reason", type: "string" },
    { name: "app", type: "string" },
    { name: "metadata", type: "string" },
  ],
} as const;

// sha256 hex of JSON.stringify(types) as the sequencer's hashedTypes lists them.
export const VOTE_TYPE_HASHES = {
  uint32: "fb8fa9816cd42974e7f1af671aa548c8c458553364ed809e45042f141de8c0d5",
  array: "5f95ed849bafb034c37e340dc06ad6fa6985d674714cb602a6bf11119ffba2a1",
  string: "afc5911fd9722b3dc5e8b16a552997510644a52d2b229c3868fb1910b112416e",
} as const;

// Recorded as the vote's app on Snapshot; the sequencer caps it at 24 chars.
export const SNAPSHOT_APP = "society-outpost";

export type SnapshotVoteTypes = typeof VOTE_TYPES_UINT32 | typeof VOTE_TYPES_STRING;

export interface SnapshotVoteTypedData {
  domain: typeof SNAPSHOT_DOMAIN;
  types: SnapshotVoteTypes;
  primaryType: "Vote";
  message: SnapshotVoteMessage;
}

const WHITESPACE = /\s/;

function assertToken(label: string, value: string): void {
  if (typeof value !== "string" || value.length === 0 || WHITESPACE.test(value)) {
    throw new Error(`Invalid Snapshot ${label}: ${JSON.stringify(value)}`);
  }
}

// Builds the Vote typed data for a single-choice ballot. A number choice is
// the 1-based option index (uint32 types); a 0x string is a shutter-encrypted
// choice (string types). The voting window is left to the sequencer.
export function buildVoteTypedData(a: {
  from: Address;
  space: string;
  proposal: string;
  choice: number | Hex;
  timestamp: number;
}): SnapshotVoteTypedData {
  assertToken("space", a.space);
  assertToken("proposal", a.proposal);
  if (!Number.isInteger(a.timestamp)) {
    throw new Error(`Invalid Snapshot vote timestamp: ${String(a.timestamp)}`);
  }

  let types: SnapshotVoteTypes;
  if (typeof a.choice === "number") {
    if (!Number.isInteger(a.choice) || a.choice < 1) {
      throw new Error(`Invalid Snapshot choice: ${String(a.choice)}`);
    }
    types = VOTE_TYPES_UINT32;
  } else if (typeof a.choice === "string" && isHex(a.choice)) {
    types = VOTE_TYPES_STRING;
  } else {
    throw new Error(`Invalid Snapshot choice: ${String(a.choice)}`);
  }

  // Key order matters for the JSON the sequencer stores and pins to IPFS.
  const message: SnapshotVoteMessage = {
    from: getAddress(a.from),
    space: a.space,
    timestamp: a.timestamp,
    proposal: a.proposal,
    choice: a.choice,
    reason: "",
    app: SNAPSHOT_APP,
    metadata: "{}",
  };

  return { domain: SNAPSHOT_DOMAIN, types, primaryType: "Vote", message };
}

// EIP-712 digest of the vote. viem wants uint64 as a bigint; the envelope keeps
// the timestamp as a plain number.
export function voteDigest(t: SnapshotVoteTypedData): Hex {
  return hashTypedData({
    domain: t.domain,
    types: t.types,
    primaryType: "Vote",
    message: { ...t.message, timestamp: BigInt(t.message.timestamp) },
  } as Parameters<typeof hashTypedData>[0]);
}

// The body POSTed to the sequencer. No primaryType and no EIP712Domain entry:
// the sequencer hashes `types` as given and rejects unknown type sets.
export function voteEnvelope(address: Address, sig: Hex, t: SnapshotVoteTypedData): VoteEnvelope {
  return {
    address: getAddress(address),
    sig,
    data: { domain: t.domain, types: t.types, message: t.message },
  };
}
