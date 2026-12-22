import type { Locator, Page } from "@playwright/test";
import { UserListSection, readAmountChip } from "./user-list";

/**
 * The two "Proposals" sections of /governance (Snapshot proposals read from
 * the hub) and the vote panel on an active proposal's card.
 */
export class GovernanceProposals {
  constructor(readonly page: Page) {}

  /** "Proposals": the governance space. */
  get section(): Locator {
    return this.page.getByTestId("governance-proposals");
  }

  /** "SPEC feedback proposals": the SPEC space. */
  get specSection(): Locator {
    return this.page.getByTestId("governance-spec-proposals");
  }

  /** The section of one space. */
  sectionOf(space: "governance" | "spec"): Locator {
    return space === "spec" ? this.specSection : this.section;
  }

  /** "Proposals for this space aren't available in this environment." and its link. */
  unavailable(space: "governance" | "spec" = "governance"): Locator {
    const testId = space === "spec" ? "governance-spec-proposals" : "governance-proposals";
    return this.sectionOf(space).getByTestId(`${testId}-unavailable`);
  }

  /** The Retry button of the error shown when the hub cannot be read. */
  retryButton(space: "governance" | "spec" = "governance"): Locator {
    return this.sectionOf(space).getByRole("button", { name: "Retry" });
  }

  /** A proposal's card in the governance section, by its title. */
  proposal(title: string): Locator {
    return this.section
      .getByTestId("governance-proposal")
      .filter({ has: this.page.getByRole("heading", { level: 3, name: title, exact: true }) });
  }

  /** The vote panel of a card. Its data-state is the eligibility kind (canVote, noPower, ...). */
  votePanel(card: Locator): Locator {
    return card.getByTestId("governance-vote-panel");
  }

  /** The button for one choice. Its accessible name stays the choice while the vote is in flight. */
  choiceButton(card: Locator, label: string): Locator {
    return this.votePanel(card).getByRole("button", { name: label, exact: true });
  }

  /** Every choice button of a card. */
  choiceButtons(card: Locator): Locator {
    return this.votePanel(card).getByTestId("governance-vote-choice");
  }

  /** "You voted For", "Vote submitted: For", "You voted (encrypted until close)". */
  voteStatus(card: Locator): Locator {
    return this.votePanel(card).getByTestId("governance-vote-voted");
  }

  /** The step of a vote in flight (role="status"). */
  stepStatus(card: Locator): Locator {
    return this.votePanel(card).getByTestId("governance-vote-status");
  }

  /** The error alert of a failed vote. */
  voteError(card: Locator): Locator {
    return this.votePanel(card).getByTestId("governance-vote-error");
  }

  /** "Vote on Snapshot →" in the vote panel. */
  snapshotLink(card: Locator): Locator {
    return this.votePanel(card).getByTestId("governance-vote-snapshot-link");
  }

  /** "Open on Snapshot →" at the foot of a card. */
  proposalLink(card: Locator): Locator {
    return card.getByTestId("governance-proposal-link");
  }
}

/** /governance: the Snapshot links, the Snapshot proposals and the list of Governors with their voting power. */
export class GovernancePage {
  /** The Governors section: the first cards, "View All Governors" and its modal. */
  readonly governors: UserListSection;
  /** The Snapshot proposals of both spaces and the in-app vote. */
  readonly proposals: GovernanceProposals;

  constructor(readonly page: Page) {
    this.proposals = new GovernanceProposals(page);
    this.governors = new UserListSection(
      page.getByTestId("governance-governors"),
      page.getByTestId("governance-governors-modal"),
      "governance-governors-row",
      "View All Governors",
    );
  }

  /** Shown in place of the cards when nobody holds the Governor badge. */
  get emptyState(): Locator {
    return this.governors.section.getByText("No governors found");
  }

  async open() {
    await this.page.goto("/governance");
  }

  /** The "n / total · p%" chip on a governor's card (a card from governors.row() or findInModal()). */
  votingPowerChip(card: Locator): Locator {
    return card.getByTestId("governance-voting-power");
  }

  /** The exact numbers behind the chip on a governor's card, and the label as shown. */
  readVotingPower(card: Locator) {
    return readAmountChip(this.votingPowerChip(card));
  }
}
