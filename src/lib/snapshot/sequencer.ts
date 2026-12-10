import { UserRejectedRequestError } from "viem";
import type { VoteEnvelope } from "@/lib/snapshot/types";

// The sequencer rejects bodies over 100 kB; check before sending.
const MAX_BODY_LENGTH = 100000;

// Error from the Snapshot sequencer. `status` is the HTTP status (0 when the
// request was never sent) and `description` is the sequencer's
// error_description, which is what the message mapping below keys on.
export class SnapshotSequencerError extends Error {
  readonly status: number;
  readonly description: string;

  constructor(status: number, description: string) {
    super(description);
    this.name = "SnapshotSequencerError";
    this.status = status;
    this.description = description;
  }
}

const readErrorDescription = async (res: Response): Promise<string> => {
  const fallback = `HTTP ${res.status}`;
  let text: string;
  try {
    text = await res.text();
  } catch {
    return res.statusText || fallback;
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return res.statusText || fallback;
  }
  if (json && typeof json === "object") {
    const { error_description, error } = json as {
      error_description?: unknown;
      error?: unknown;
    };
    if (typeof error_description === "string") return error_description;
    if (typeof error === "string") return error;
  }
  return fallback;
};

// POSTs a signed vote envelope to the sequencer and returns the receipt id.
export async function postVote(
  sequencerUrl: string,
  envelope: VoteEnvelope,
  fetchImpl?: typeof fetch,
): Promise<{ id: string; ipfs?: string }> {
  const body = JSON.stringify(envelope);
  if (body.length > MAX_BODY_LENGTH) {
    throw new SnapshotSequencerError(0, "too large");
  }
  const doFetch = fetchImpl ?? globalThis.fetch;
  const res = await doFetch(sequencerUrl, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body,
  });
  if (!res.ok) {
    throw new SnapshotSequencerError(
      res.status,
      await readErrorDescription(res),
    );
  }
  const json = (await res.json()) as { id: string; ipfs?: string };
  return json.ipfs === undefined
    ? { id: json.id }
    : { id: json.id, ipfs: json.ipfs };
}

// True when the wallet (or anything wrapping its error) reports that the
// user declined: viem's UserRejectedRequestError, its name, or EIP-1193 code
// 4001 anywhere in the cause chain.
export function isUserRejection(e: unknown): boolean {
  let current: unknown = e;
  for (let depth = 0; depth < 10 && current != null; depth++) {
    if (current instanceof UserRejectedRequestError) return true;
    if (typeof current !== "object") return false;
    const obj = current as { code?: unknown; name?: unknown; cause?: unknown };
    if (obj.code === 4001) return true;
    if (obj.name === "UserRejectedRequestError") return true;
    current = obj.cause;
  }
  return false;
}

const DESCRIPTION_MESSAGES: Record<string, string> = {
  "no voting power":
    "Your Society account had no voting power at this proposal's snapshot.",
  "not in voting window": "Voting is not open for this proposal.",
  "wrong timestamp": "Snapshot rejected the vote time. Check your device clock.",
  "signature validation failed":
    "Snapshot could not verify the signature. Vote on Snapshot instead.",
  "already voted at later time": "A newer vote is already recorded.",
  "wrong types":
    "This app version can't vote right now. Vote on Snapshot instead.",
  "wrong domain":
    "This app version can't vote right now. Vote on Snapshot instead.",
  "wrong envelope format":
    "This app version can't vote right now. Vote on Snapshot instead.",
  "unknown proposal": "Proposal not found on Snapshot.",
  "unknown space": "Proposal not found on Snapshot.",
};

const STATUS_MESSAGES: Record<number, string> = {
  425: "Your vote is already being processed.",
  503: "Snapshot is updating. Try again shortly.",
};

// User-facing text for an error thrown while casting a vote.
export function voteErrorMessage(e: unknown): string {
  if (e instanceof SnapshotSequencerError) {
    if (Object.prototype.hasOwnProperty.call(DESCRIPTION_MESSAGES, e.description)) {
      return DESCRIPTION_MESSAGES[e.description];
    }
    if (Object.prototype.hasOwnProperty.call(STATUS_MESSAGES, e.status)) {
      return STATUS_MESSAGES[e.status];
    }
  }
  if (isUserRejection(e)) return "Signature cancelled.";
  return "Couldn't submit the vote. Try again.";
}

// The sequencer answers "duplicate message" when this exact signed vote was
// already accepted; callers treat that as success.
export function isDuplicateVote(e: unknown): boolean {
  return (
    e instanceof SnapshotSequencerError && e.description === "duplicate message"
  );
}
