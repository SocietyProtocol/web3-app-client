import { describe, expect, it } from "vitest";
import type { Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { lightAccountAddress } from "@/lib/smart-account";
import {
  inAppVoteBlocker,
  isSupportedVoteKind,
  voteEligibility,
  type VoteEligibility,
} from "@/lib/snapshot/eligibility";
import type { HubProposal, HubSpace, HubVote, HubVp } from "@/lib/snapshot/types";

const SEPOLIA = 11155111;

// Fixed owner E (anvil key #0) and its Light Account S.
const E = privateKeyToAccount(
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
).address;
const S = lightAccountAddress(E);
const OTHER: Address = "0x1111111111111111111111111111111111111111";

const space: HubSpace = {
  id: "e2e-society.eth",
  name: "Society",
  network: String(SEPOLIA),
  voting: { privacy: null, type: null },
};

const proposal: HubProposal = {
  id: `0x${"ab".repeat(32)}`,
  title: "Proposal",
  start: 1,
  end: 2,
  snapshot: "100",
  state: "active",
  type: "basic",
  privacy: "",
  choices: ["For", "Against", "Abstain"],
  scores: [0, 0, 0],
  scores_total: 0,
  scores_state: "pending",
  votes: 0,
  network: String(SEPOLIA),
  author: OTHER,
  created: 0,
};

const vote: HubVote = { id: "0xvote", voter: S, created: 5, choice: 1, vp: 1 };
const vp = (n: number): HubVp => ({ vp: n, vp_state: "final" });

type Identity = Parameters<typeof voteEligibility>[0]["identity"];
const eoa: Identity = {
  connected: true,
  address: S,
  ownerAddress: E,
  isContractWallet: false,
  isLoading: false,
};

type Input = Parameters<typeof voteEligibility>[0];
const base: Input = {
  space,
  proposal,
  appChainId: SEPOLIA,
  identity: eoa,
  vpS: vp(1),
  vpE: vp(0),
  existingVote: null,
  existingVoteE: null,
};

describe("isSupportedVoteKind", () => {
  it.each([
    ["basic", "", true],
    ["basic", "none", true],
    ["basic", "shutter", true],
    ["single-choice", "", true],
    ["single-choice", "shutter", true],
    ["approval", "", false],
    ["ranked-choice", "none", false],
    ["weighted", "", false],
    ["quadratic", "", false],
    ["basic", "unknown", false],
    ["single-choice", "any", false],
  ])("type %s privacy %j -> %s", (type, privacy, expected) => {
    expect(isSupportedVoteKind({ type, privacy })).toBe(expected);
  });

  it("treats a missing privacy as plain", () => {
    expect(
      isSupportedVoteKind({ type: "basic", privacy: null as unknown as string }),
    ).toBe(true);
  });
});

describe("inAppVoteBlocker", () => {
  it.each<[string, Parameters<typeof inAppVoteBlocker>[0], ReturnType<typeof inAppVoteBlocker>]>([
    ["supported active proposal", { space, proposal, appChainId: SEPOLIA }, null],
    ["no space", { space: null, proposal, appChainId: SEPOLIA }, "noSpace"],
    [
      "space on mainnet, app on Sepolia",
      { space: { ...space, network: "1" }, proposal, appChainId: SEPOLIA },
      "otherNetwork",
    ],
    [
      "proposal on another network",
      { space, proposal: { ...proposal, network: "1" }, appChainId: SEPOLIA },
      "otherNetwork",
    ],
    [
      "mainnet space and proposal, mainnet app",
      {
        space: { ...space, network: "1" },
        proposal: { ...proposal, network: "1" },
        appChainId: 1,
      },
      null,
    ],
    [
      "approval ballot",
      { space, proposal: { ...proposal, type: "approval" }, appChainId: SEPOLIA },
      "unsupportedType",
    ],
    [
      "unknown privacy",
      { space, proposal: { ...proposal, privacy: "unknown" }, appChainId: SEPOLIA },
      "unsupportedType",
    ],
    [
      "closed",
      { space, proposal: { ...proposal, state: "closed" }, appChainId: SEPOLIA },
      "notActive",
    ],
    [
      "pending",
      { space, proposal: { ...proposal, state: "pending" }, appChainId: SEPOLIA },
      "notActive",
    ],
    // Precedence: noSpace > otherNetwork > unsupportedType > notActive.
    [
      "no space beats everything",
      {
        space: null,
        proposal: { ...proposal, network: "1", type: "approval", state: "closed" },
        appChainId: SEPOLIA,
      },
      "noSpace",
    ],
    [
      "otherNetwork beats unsupportedType and notActive",
      {
        space,
        proposal: { ...proposal, network: "1", type: "approval", state: "closed" },
        appChainId: SEPOLIA,
      },
      "otherNetwork",
    ],
    [
      "unsupportedType beats notActive",
      {
        space,
        proposal: { ...proposal, type: "approval", state: "closed" },
        appChainId: SEPOLIA,
      },
      "unsupportedType",
    ],
  ])("%s", (_name, input, expected) => {
    expect(inAppVoteBlocker(input)).toBe(expected);
  });
});

describe("voteEligibility", () => {
  const cases: [string, Partial<Input>, VoteEligibility][] = [
    ["can vote with power on S", {}, { kind: "canVote", vp: 1, existing: null, owner: null }],
    [
      "existing vote is passed through",
      { vpS: vp(3), existingVote: vote },
      { kind: "canVote", vp: 3, existing: vote, owner: null },
    ],
    [
      "existingVote null stays null",
      { existingVote: null },
      { kind: "canVote", vp: 1, existing: null, owner: null },
    ],
    [
      "S's vote not loaded yet",
      { existingVote: undefined },
      { kind: "loading" },
    ],
    [
      "no power does not need S's vote",
      { vpS: vp(0), vpE: vp(0), existingVote: undefined },
      { kind: "noPower" },
    ],
    [
      "can vote waits for vpE",
      { vpE: undefined },
      { kind: "loading" },
    ],
    ["no space", { space: null }, { kind: "readOnly", reason: "noSpace" }],
    [
      "space network 1 vs app Sepolia",
      { space: { ...space, network: "1" } },
      { kind: "readOnly", reason: "otherNetwork" },
    ],
    [
      "proposal network 1 vs app Sepolia",
      { proposal: { ...proposal, network: "1" } },
      { kind: "readOnly", reason: "otherNetwork" },
    ],
    [
      "app on mainnet, space on Sepolia",
      { appChainId: 1 },
      { kind: "readOnly", reason: "otherNetwork" },
    ],
    [
      "approval ballot",
      { proposal: { ...proposal, type: "approval" } },
      { kind: "readOnly", reason: "unsupportedType" },
    ],
    [
      "unknown privacy",
      { proposal: { ...proposal, privacy: "unknown" } },
      { kind: "readOnly", reason: "unsupportedType" },
    ],
    [
      "closed proposal",
      { proposal: { ...proposal, state: "closed" } },
      { kind: "notActive", state: "closed" },
    ],
    [
      "pending proposal",
      { proposal: { ...proposal, state: "pending" } },
      { kind: "notActive", state: "pending" },
    ],
    [
      "blocker beats disconnected",
      {
        proposal: { ...proposal, state: "closed" },
        identity: { connected: false, isContractWallet: false, isLoading: false },
      },
      { kind: "notActive", state: "closed" },
    ],
    [
      "disconnected",
      { identity: { connected: false, isContractWallet: false, isLoading: false } },
      { kind: "disconnected" },
    ],
    [
      "disconnected beats loading",
      { identity: { connected: false, isContractWallet: false, isLoading: true } },
      { kind: "disconnected" },
    ],
    ["identity loading", { identity: { ...eoa, isLoading: true } }, { kind: "loading" }],
    [
      "address not known yet",
      { identity: { ...eoa, address: undefined } },
      { kind: "loading" },
    ],
    [
      "owner not known yet",
      { identity: { ...eoa, ownerAddress: undefined } },
      { kind: "loading" },
    ],
    [
      "loading beats contract wallet",
      { identity: { ...eoa, isLoading: true, isContractWallet: true } },
      { kind: "loading" },
    ],
    [
      "contract wallet",
      { identity: { ...eoa, isContractWallet: true } },
      { kind: "contractWallet" },
    ],
    [
      "contract wallet beats noPower",
      { identity: { ...eoa, isContractWallet: true }, vpS: vp(0), vpE: vp(0) },
      { kind: "contractWallet" },
    ],
    [
      "contract wallet beats canVote",
      { identity: { ...eoa, isContractWallet: true }, vpS: vp(1) },
      { kind: "contractWallet" },
    ],
    [
      "account is not the owner's Light Account",
      { identity: { ...eoa, address: OTHER } },
      { kind: "accountMismatch" },
    ],
    [
      "account mismatch beats canVote",
      { identity: { ...eoa, address: OTHER }, vpS: vp(5) },
      { kind: "accountMismatch" },
    ],
    [
      "owner connected as itself is a mismatch",
      { identity: { ...eoa, address: E } },
      { kind: "accountMismatch" },
    ],
    [
      "address case does not matter",
      { identity: { ...eoa, address: S.toLowerCase() as Address } },
      { kind: "canVote", vp: 1, existing: null, owner: null },
    ],
    ["vp(S) not loaded", { vpS: undefined }, { kind: "loading" }],
    [
      "vp(S) not loaded, even with vp(E)",
      { vpS: undefined, vpE: vp(1) },
      { kind: "loading" },
    ],
    ["vp(S) 0, vp(E) not loaded", { vpS: vp(0), vpE: undefined }, { kind: "loading" }],
    [
      "power on old wallet",
      { vpS: vp(0), vpE: vp(1) },
      { kind: "powerOnOldWallet", ownerAddress: E, vp: 1, existing: null },
    ],
    [
      "power on old wallet passes E's vote through",
      { vpS: vp(0), vpE: vp(1), existingVoteE: { ...vote, voter: E } },
      { kind: "powerOnOldWallet", ownerAddress: E, vp: 1, existing: { ...vote, voter: E } },
    ],
    [
      "power on old wallet waits for E's vote",
      { vpS: vp(0), vpE: vp(1), existingVoteE: undefined },
      { kind: "loading" },
    ],
    [
      "old wallet address is checksummed",
      {
        identity: { ...eoa, ownerAddress: E.toLowerCase() as Address },
        vpS: vp(0),
        vpE: vp(2),
      },
      { kind: "powerOnOldWallet", ownerAddress: E, vp: 2, existing: null },
    ],
    ["no power anywhere", { vpS: vp(0), vpE: vp(0) }, { kind: "noPower" }],
    [
      "power on S and on E: S votes here, E's power is reported",
      { vpS: vp(1), vpE: vp(4) },
      { kind: "canVote", vp: 1, existing: null, owner: { ownerAddress: E, vp: 4, existing: null } },
    ],
    [
      "power on S and on E passes both votes through",
      { vpS: vp(10), vpE: vp(1000), existingVote: vote, existingVoteE: { ...vote, voter: E } },
      {
        kind: "canVote",
        vp: 10,
        existing: vote,
        owner: { ownerAddress: E, vp: 1000, existing: { ...vote, voter: E } },
      },
    ],
    [
      "power on S and on E waits for E's vote",
      { vpS: vp(1), vpE: vp(4), existingVoteE: undefined },
      { kind: "loading" },
    ],
    [
      "power on S only does not need E's vote",
      { vpS: vp(1), vpE: vp(0), existingVoteE: undefined },
      { kind: "canVote", vp: 1, existing: null, owner: null },
    ],
  ];

  it.each(cases)("%s", (_name, overrides, expected) => {
    expect(voteEligibility({ ...base, ...overrides })).toEqual(expected);
  });

  it("covers every kind", () => {
    const kinds = new Set(cases.map(([, , e]) => e.kind));
    expect([...kinds].sort()).toEqual(
      [
        "accountMismatch",
        "canVote",
        "contractWallet",
        "disconnected",
        "loading",
        "noPower",
        "notActive",
        "powerOnOldWallet",
        "readOnly",
      ].sort(),
    );
  });
});
