import type { HubProposal, HubVote } from "@/lib/snapshot/types";
import type { CastStep } from "@/lib/snapshot/cast";
import type { SnapshotVoteReceipt } from "./useCastSnapshotVote";

/** 0x1234…abcd */
export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/** The label of a 1-based single choice, or undefined when out of range. */
export function choiceLabel(proposal: Pick<HubProposal, "choices">, choice: unknown): string | undefined {
  if (typeof choice !== "number" || !Number.isInteger(choice)) return undefined;
  return proposal.choices[choice - 1];
}

/**
 * What the panel says about the viewer's vote. The hub vote wins once it is
 * at least as new as the vote this page submitted; until then the receipt
 * stands in for it (the hub indexes a vote a moment after it is accepted).
 */
export function votedText(
  proposal: Pick<HubProposal, "choices" | "privacy">,
  existing: HubVote | null,
  receipt: SnapshotVoteReceipt | null,
): string | null {
  const hubIsCurrent =
    existing && (!receipt || existing.created >= Math.floor(receipt.since / 1000));
  if (hubIsCurrent) {
    if (proposal.privacy === "shutter") return "You voted (encrypted until close)";
    const label = choiceLabel(proposal, existing.choice);
    return label ? `You voted ${label}` : "You voted";
  }
  if (receipt) {
    const label = choiceLabel(proposal, receipt.choice);
    return label ? `Vote submitted: ${label}` : "Vote submitted";
  }
  return null;
}

/** Status line for a vote in flight. */
export function stepText(step: CastStep | "idle"): string {
  switch (step) {
    case "switching":
      return "Switching network…";
    case "encrypting":
      return "Encrypting your vote…";
    case "signing":
      return "Confirm in your wallet…";
    case "verifying":
    case "submitting":
      return "Submitting…";
    default:
      return "";
  }
}

/** Label of a choice button while a vote is in flight. */
export function pendingButtonText(step: CastStep | "idle"): string {
  return step === "signing" || step === "switching" ? "Confirm in your wallet…" : "Submitting…";
}

/** Results are shown once the scores are final. */
export function resultRows(
  proposal: Pick<HubProposal, "choices" | "scores" | "scores_total" | "scores_state">,
): { label: string; score: number; percent: number }[] | null {
  if (proposal.scores_state !== "final") return null;
  const total = proposal.scores_total;
  return proposal.choices.map((label, i) => {
    const score = proposal.scores[i] ?? 0;
    return { label, score, percent: total > 0 ? (score / total) * 100 : 0 };
  });
}

export function stateLabel(state: string): string {
  if (state === "active") return "Active";
  if (state === "pending") return "Pending";
  if (state === "closed") return "Closed";
  return state;
}
