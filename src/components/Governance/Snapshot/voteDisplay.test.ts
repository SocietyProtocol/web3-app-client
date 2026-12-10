import { describe, expect, it } from "vitest";

import {
  choiceLabel,
  ownerPowerText,
  pendingButtonText,
  resultRows,
  shortAddress,
  stepText,
  votedText,
} from "./voteDisplay";

const proposal = { choices: ["For", "Against", "Abstain"], privacy: "" };
const vote = (choice: unknown, created: number) => ({ id: "v", voter: "0x1", created, choice, vp: 1 });

describe("voteDisplay", () => {
  it("shortens an address", () => {
    expect(shortAddress("0x1234567890abcdef1234567890abcdef12345678")).toBe("0x1234…5678");
  });

  it("maps a 1-based choice to its label", () => {
    expect(choiceLabel(proposal, 1)).toBe("For");
    expect(choiceLabel(proposal, 3)).toBe("Abstain");
    expect(choiceLabel(proposal, 0)).toBeUndefined();
    expect(choiceLabel(proposal, "0xabc")).toBeUndefined();
  });

  it("describes the recorded vote, the receipt until the hub catches up, or nothing", () => {
    expect(votedText(proposal, null, null)).toBeNull();
    expect(votedText(proposal, vote(2, 100), null)).toBe("You voted Against");
    expect(votedText({ ...proposal, privacy: "shutter" }, vote("0xab", 100), null)).toBe(
      "You voted (encrypted until close)",
    );
    const receipt = { id: "r", choice: 1, since: 200_000 };
    // The hub still has the older vote.
    expect(votedText(proposal, vote(2, 150), receipt)).toBe("Vote submitted: For");
    expect(votedText(proposal, null, receipt)).toBe("Vote submitted: For");
    expect(votedText(proposal, vote(1, 200), receipt)).toBe("You voted For");
  });

  it("reports the owner wallet's separate power and its vote", () => {
    const owner = { ownerAddress: "0x1234567890abcdef1234567890abcdef12345678", vp: 1000, existing: null };
    const head =
      "Your wallet 0x1234…5678 also has 1,000 voting power on this proposal. It counts separately from your Society account's vote";
    expect(ownerPowerText(proposal, owner)).toBe(`${head}: vote with that wallet on Snapshot.`);
    expect(ownerPowerText(proposal, { ...owner, existing: vote(2, 100) })).toBe(
      `${head}. That wallet voted Against on Snapshot.`,
    );
    expect(ownerPowerText({ ...proposal, privacy: "shutter" }, { ...owner, existing: vote("0xab", 100) })).toBe(
      `${head}. That wallet has voted on Snapshot (encrypted until close).`,
    );
    expect(ownerPowerText(proposal, { ...owner, existing: vote(9, 100) })).toBe(
      `${head}. That wallet has voted on Snapshot.`,
    );
  });

  it("names the step in flight", () => {
    expect(stepText("signing")).toBe("Confirm in your wallet…");
    expect(stepText("submitting")).toBe("Submitting…");
    expect(stepText("idle")).toBe("");
    expect(pendingButtonText("signing")).toBe("Confirm in your wallet…");
    expect(pendingButtonText("verifying")).toBe("Submitting…");
  });

  it("shows results only once the scores are final", () => {
    const p = { choices: ["For", "Against"], scores: [3, 1], scores_total: 4, scores_state: "final" };
    expect(resultRows(p)).toEqual([
      { label: "For", score: 3, percent: 75 },
      { label: "Against", score: 1, percent: 25 },
    ]);
    expect(resultRows({ ...p, scores_state: "pending" })).toBeNull();
    expect(resultRows({ ...p, scores: [], scores_total: 0 })?.[0].percent).toBe(0);
  });
});
