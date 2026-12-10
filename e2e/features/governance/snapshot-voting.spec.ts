import { createHash } from "node:crypto";
import {
  decodeAbiParameters,
  encodeAbiParameters,
  getAddress,
  hashTypedData,
  isAddressEqual,
  recoverTypedDataAddress,
  size,
  slice,
  type Address,
  type Hex,
} from "viem";
import { EIP6492_MAGIC } from "../../../src/lib/light-account-signature";
import { LIGHT_ACCOUNT_FACTORY, encodeCreateAccount } from "../../../src/lib/smart-account";
import type { VoteEnvelope } from "../../../src/lib/snapshot/types";
import { VOTE_TYPE_HASHES } from "../../../src/lib/snapshot/vote";
import { CHAIN_ID, GOVERNOR_BADGE } from "../../env/hermetic";
import { expect, test, type Persona } from "../../fixtures";
import {
  E2E_SPACE_ID,
  SNAPSHOT_LINK_ORIGIN,
  installSnapshotFake,
  snapshotProposal,
  snapshotSpace,
} from "../../support/backends/snapshot";
import type { Chain } from "../../support/chain/chain";
import { GovernanceContent } from "../../support/pages/governance-content";
import type { WalletRequest } from "../../support/wallet/test-wallet";

/**
 * In-app Snapshot voting on /governance.
 *
 * The Society account S (the owner's Light Account) votes; the owner wallet
 * E signs a LightAccountMessage over the Snapshot vote digest, and the app
 * wraps that in EIP-6492 so the same signature works whether S is deployed
 * or not. The hub and the sequencer are fakes on page.route
 * (support/backends/snapshot.ts); the tests check the POSTed envelope
 * against the local chain with viem, as the real sequencer would.
 */

/** The spaces of the tested build (NEXT_PUBLIC_SNAPSHOT_URL and _SPEC_URL in APP_BUILD_ENV). */
const SNAPSHOT_URL = `${SNAPSHOT_LINK_ORIGIN}/#/s:${E2E_SPACE_ID}`;
const SNAPSHOT_SPEC_URL = `${SNAPSHOT_LINK_ORIGIN}/#/s:e2e-spec.eth`;
/** Where the app serves the shutter wasm (public/shutter). */
const SHUTTER_WASM_PATH = "/shutter/shutter-crypto-1.0.1.wasm";

const sha256 = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

const proposalUrl = (id: string) => `${SNAPSHOT_URL}/proposal/${id}`;

/** 0x1234…abcd, as the panel prints an address. */
const short = (address: Address) => `${address.slice(0, 6)}…${address.slice(-4)}`;

/** Only S has voting power. */
const powerOn = (address: Address) => (voter: string) => (voter === address.toLowerCase() ? 1 : 0);

/**
 * The EIP-712 hash Snapshot checks the signature against, computed here
 * from the envelope as POSTed. `timestamp` replaces the message's own, to
 * show that a changed message no longer verifies.
 */
function voteHash(envelope: VoteEnvelope, timestamp = envelope.data.message.timestamp): Hex {
  const { domain, types, message } = envelope.data;
  return hashTypedData({
    domain,
    types,
    primaryType: "Vote",
    message: { ...message, timestamp: BigInt(timestamp) },
  } as unknown as Parameters<typeof hashTypedData>[0]);
}

type LightAccountRequest = {
  domain: { name?: string; version?: string; chainId?: number | string; verifyingContract?: Address };
  primaryType: string;
  message: { message: Hex };
};

/**
 * Everything about one vote that does not depend on the choice: the
 * envelope's shape, the wallet's typed-data request, the layout of the
 * EIP-6492 signature, and that the chain accepts it for S.
 */
async function expectSignedForAccount(
  chain: Chain,
  { envelope, request, me }: { envelope: VoteEnvelope; request: WalletRequest; me: Persona },
) {
  const account = getAddress(me.address);

  // The envelope: only what the sequencer reads, the voter is S.
  expect(Object.keys(envelope).sort()).toEqual(["address", "data", "sig"]);
  expect(Object.keys(envelope.data).sort()).toEqual(["domain", "message", "types"]);
  expect(envelope.address).toBe(account);
  expect(envelope.data.message.from).toBe(account);
  expect(envelope.data.domain).toEqual({ name: "snapshot", version: "0.1.4" });
  expect(envelope.data.types).not.toHaveProperty("EIP712Domain");
  expect(envelope.data.message.space).toBe(E2E_SPACE_ID);
  expect(envelope.data.message.reason).toBe("");
  expect(envelope.data.message.app).toBe("society-outpost");
  expect(envelope.data.message.metadata).toBe("{}");
  expect(Number.isInteger(envelope.data.message.timestamp)).toBe(true);

  // The wallet was asked to sign a LightAccountMessage for S on the app chain, over the vote's hash.
  expect(request.method).toBe("eth_signTypedData_v4");
  expect(request.outcome).toBe("ok");
  const [signer, payload] = request.params as [Address, string | LightAccountRequest];
  expect(isAddressEqual(signer, me.ownerAddress)).toBe(true);
  const typed = (typeof payload === "string" ? JSON.parse(payload) : payload) as LightAccountRequest;
  expect(typed.primaryType).toBe("LightAccountMessage");
  expect(typed.domain.name).toBe("LightAccount");
  expect(typed.domain.version).toBe("2");
  expect(Number(typed.domain.chainId)).toBe(CHAIN_ID);
  expect(isAddressEqual(typed.domain.verifyingContract!, account)).toBe(true);
  const digest = voteHash(envelope);
  expect(typed.message.message).toBe(encodeAbiParameters([{ type: "bytes32" }], [digest]));

  // The signature: EIP-6492 (factory, createAccount(E, 0), 0x00 || owner signature) || magic.
  const sig = envelope.sig;
  expect(sig.toLowerCase().endsWith(EIP6492_MAGIC.slice(2))).toBe(true);
  const [factory, factoryData, inner] = decodeAbiParameters(
    [{ type: "address" }, { type: "bytes" }, { type: "bytes" }],
    slice(sig, 0, size(sig) - 32),
  );
  expect(isAddressEqual(factory, LIGHT_ACCOUNT_FACTORY)).toBe(true);
  expect(factoryData.toLowerCase()).toBe(encodeCreateAccount(me.ownerAddress).toLowerCase());
  expect(size(inner)).toBe(66);
  expect(slice(inner, 0, 1)).toBe("0x00");
  const recovered = await recoverTypedDataAddress({
    domain: { name: "LightAccount", version: "2", chainId: CHAIN_ID, verifyingContract: account },
    types: { LightAccountMessage: [{ name: "message", type: "bytes" }] },
    primaryType: "LightAccountMessage",
    message: { message: typed.message.message },
    signature: slice(inner, 1),
  });
  expect(isAddressEqual(recovered, me.ownerAddress)).toBe(true);

  // What the sequencer does: the chain accepts the signature for S, and not for another message.
  expect(await chain.public.verifyHash({ address: account, hash: digest, signature: sig })).toBe(true);
  expect(
    await chain.public.verifyHash({
      address: account,
      hash: voteHash(envelope, envelope.data.message.timestamp + 1),
      signature: sig,
    }),
  ).toBe(false);
}

/** Nothing about Snapshot went to a real host. */
function expectNoRealSnapshotTraffic(blocked: string[]) {
  expect(blocked.filter((url) => /snapshot\.(org|box)/.test(url))).toEqual([]);
}

test.describe("governance: Snapshot voting in the app", { tag: "@unverified" }, () => {
  test(
    "L8: a Governor whose Society account is not deployed votes For with one signature of the wallet, and the chain accepts it for the account",
    { tag: ["@core"] },
    async ({ persona, pages, page, wallet, chain, network }) => {
      const me = await persona("new");
      await chain.mintBadge({ badgeId: GOVERNOR_BADGE, to: me.address });
      expect(await chain.isContract(me.address), "the Light Account is not deployed").toBe(false);
      const proposal = snapshotProposal({ privacy: "" });
      const fake = await installSnapshotFake(page, {
        space: snapshotSpace(),
        proposals: [proposal],
        vp: powerOn(me.address),
      });

      await pages.governance.open();
      await pages.shell.connect();
      const voting = pages.governance.proposals;
      const card = voting.proposal(proposal.title);
      await expect(voting.votePanel(card)).toHaveAttribute("data-state", "canVote");
      await expect(voting.choiceButtons(card)).toHaveCount(3);
      await expect(voting.votePanel(card)).toContainText(short(getAddress(me.address)));

      wallet.clearRequests();
      await voting.choiceButton(card, "For").click();
      await expect(voting.voteStatus(card)).toHaveText(/^(You voted For|Vote submitted: For)$/);
      await expect(pages.shell.toast("success").filter({ hasText: "Vote submitted" })).toBeVisible();

      // One typed-data signature, nothing that costs gas, one POST.
      expect(wallet.signatureRequests().map((request) => `${request.method}:${request.outcome}`)).toEqual([
        "eth_signTypedData_v4:ok",
      ]);
      expect(wallet.sendTransactionRequests()).toHaveLength(0);
      expect(wallet.sendCallsRequests()).toHaveLength(0);
      expect(fake.envelopes).toHaveLength(1);
      const [envelope] = fake.envelopes;

      // A plain single-choice vote: uint32 choice 1.
      expect(sha256(envelope.data.types)).toBe(VOTE_TYPE_HASHES.uint32);
      expect(envelope.data.message.choice).toBe(1);
      expect(envelope.data.message.proposal).toBe(proposal.id);
      await expectSignedForAccount(chain, { envelope, request: wallet.signatureRequests()[0], me });

      // Voting deployed nothing.
      expect(await chain.isContract(me.address)).toBe(false);
      expectNoRealSnapshotTraffic(network.blocked);
    },
  );

  test(
    "L9: once the Society account is deployed the vote is still EIP-6492 wrapped, and the chain still accepts it",
    { tag: ["@core"] },
    async ({ persona, pages, page, wallet, chain, network }) => {
      const me = await persona("governor");
      await chain.deployLightAccount(me.ownerAddress);
      expect(await chain.isContract(me.address), "the Light Account is deployed").toBe(true);
      const proposal = snapshotProposal({ privacy: "none" });
      const fake = await installSnapshotFake(page, {
        space: snapshotSpace(),
        proposals: [proposal],
        vp: powerOn(me.address),
      });

      await pages.governance.open();
      await pages.shell.connect();
      const voting = pages.governance.proposals;
      const card = voting.proposal(proposal.title);
      await expect(voting.votePanel(card)).toHaveAttribute("data-state", "canVote");

      wallet.clearRequests();
      await voting.choiceButton(card, "Against").click();
      await expect(voting.voteStatus(card)).toHaveText(/^(You voted Against|Vote submitted: Against)$/);

      expect(fake.envelopes).toHaveLength(1);
      const [envelope] = fake.envelopes;
      expect(sha256(envelope.data.types)).toBe(VOTE_TYPE_HASHES.uint32);
      expect(envelope.data.message.choice).toBe(2);
      expect(wallet.signatureRequests()).toHaveLength(1);
      await expectSignedForAccount(chain, { envelope, request: wallet.signatureRequests()[0], me });
      expectNoRealSnapshotTraffic(network.blocked);
    },
  );

  test(
    "L10: on a shutter proposal the choice is encrypted with the wasm from the app's own origin before it is signed",
    { tag: ["@core"] },
    async ({ persona, pages, page, wallet, chain, network }) => {
      const me = await persona("governor");
      const proposal = snapshotProposal({ privacy: "shutter" });
      const fake = await installSnapshotFake(page, {
        space: snapshotSpace({ voting: { privacy: "shutter", type: "basic" } }),
        proposals: [proposal],
        vp: powerOn(me.address),
      });

      await pages.governance.open();
      await pages.shell.connect();
      const voting = pages.governance.proposals;
      const card = voting.proposal(proposal.title);
      await expect(card.getByTestId("governance-proposal-encrypted")).toHaveText(
        "Votes are encrypted until the proposal closes.",
      );
      await expect(voting.votePanel(card)).toHaveAttribute("data-state", "canVote");

      wallet.clearRequests();
      const wasmResponse = page.waitForResponse((response) => new URL(response.url()).pathname === SHUTTER_WASM_PATH);
      await voting.choiceButton(card, "For").click();

      // The wasm: from the app's origin, served as application/wasm (instantiateStreaming needs it).
      const wasm = await wasmResponse;
      expect(new URL(wasm.url()).origin).toBe(new URL(page.url()).origin);
      expect(wasm.status()).toBe(200);
      expect(wasm.headers()["content-type"]).toMatch(/^application\/wasm/);

      await expect(voting.voteStatus(card)).toHaveText(
        /^(You voted \(encrypted until close\)|Vote submitted: For)$/,
      );
      expect(fake.envelopes).toHaveLength(1);
      const [envelope] = fake.envelopes;

      // The string vote types, the choice is the ciphertext as lowercase hex.
      expect(sha256(envelope.data.types)).toBe(VOTE_TYPE_HASHES.string);
      const choice = envelope.data.message.choice;
      expect(typeof choice).toBe("string");
      expect(choice).toMatch(/^0x[0-9a-f]+$/);
      expect(size(choice as Hex)).toBeGreaterThanOrEqual(100);
      expect(size(choice as Hex)).toBeLessThanOrEqual(400);
      expect(wallet.signatureRequests()).toHaveLength(1);
      await expectSignedForAccount(chain, { envelope, request: wallet.signatureRequests()[0], me });

      expect(network.blocked.filter((url) => url.includes("shutter"))).toEqual([]);
      expectNoRealSnapshotTraffic(network.blocked);
    },
  );

  test(
    "L11: a wallet on another network is switched to the app chain before it signs; a refused switch signs and sends nothing",
    { tag: ["@edge"] },
    async ({ persona, pages, page, wallet, chain }) => {
      const me = await persona("governor");
      const proposal = snapshotProposal();
      const fake = await installSnapshotFake(page, {
        space: snapshotSpace(),
        proposals: [proposal],
        vp: powerOn(me.address),
      });

      await pages.governance.open();
      await pages.shell.connect();
      const voting = pages.governance.proposals;
      const card = voting.proposal(proposal.title);
      await expect(voting.votePanel(card)).toHaveAttribute("data-state", "canVote");

      // The wallet moves to mainnet. The vote switches it back first, then signs.
      await wallet.setChainId(1);
      await expect(voting.votePanel(card)).toHaveAttribute("data-state", "canVote");
      wallet.clearRequests();
      await voting.choiceButton(card, "For").click();
      await expect(voting.voteStatus(card)).toHaveText(/^(You voted For|Vote submitted: For)$/);
      expect(wallet.requestsOf("wallet_switchEthereumChain").map((request) => request.outcome)).toEqual(["ok"]);
      const methods = wallet.methods();
      expect(methods.indexOf("wallet_switchEthereumChain")).toBeLessThan(methods.indexOf("eth_signTypedData_v4"));
      expect(wallet.reportedChainId).toBe(CHAIN_ID);
      expect(fake.envelopes).toHaveLength(1);
      await expectSignedForAccount(chain, {
        envelope: fake.envelopes[0],
        request: wallet.signatureRequests()[0],
        me,
      });

      // Again on mainnet, and this time the switch is refused: no signature, no POST.
      await wallet.setChainId(1);
      await expect(voting.votePanel(card)).toHaveAttribute("data-state", "canVote");
      wallet.rejectNextChainSwitch();
      wallet.clearRequests();
      await voting.choiceButton(card, "Against").click();
      await expect(voting.voteError(card)).toBeVisible();
      await expect(voting.voteError(card)).toContainText("Switch your wallet");
      expect(wallet.requestsOf("wallet_switchEthereumChain").map((request) => request.outcome)).toEqual([
        "rejected",
      ]);
      expect(wallet.signatureRequests()).toHaveLength(0);
      expect(fake.envelopes).toHaveLength(1);
      await expect(voting.choiceButton(card, "Against")).toBeEnabled();
    },
  );

  test(
    "L12: a cancelled signature sends nothing and can be retried; a sequencer refusal shows its reason and the buttons come back",
    { tag: ["@edge"] },
    async ({ persona, pages, page, wallet, chain }) => {
      const me = await persona("governor");
      const proposal = snapshotProposal();
      const fake = await installSnapshotFake(page, {
        space: snapshotSpace(),
        proposals: [proposal],
        vp: powerOn(me.address),
      });

      await pages.governance.open();
      await pages.shell.connect();
      const voting = pages.governance.proposals;
      const card = voting.proposal(proposal.title);
      await expect(voting.votePanel(card)).toHaveAttribute("data-state", "canVote");

      // Cancelled in the wallet: the alert, no toast, nothing POSTed.
      wallet.clearRequests();
      wallet.rejectNextSignature();
      await voting.choiceButton(card, "For").click();
      await expect(voting.voteError(card)).toHaveText("Signature cancelled.");
      expect(wallet.signatureRequests().map((request) => request.outcome)).toEqual(["rejected"]);
      expect(fake.envelopes).toHaveLength(0);
      await expect(pages.shell.toast("error")).toHaveCount(0);
      await expect(voting.choiceButton(card, "For")).toBeEnabled();

      // The retry goes through.
      await voting.choiceButton(card, "For").click();
      await expect(voting.voteStatus(card)).toHaveText(/^(You voted For|Vote submitted: For)$/);
      await expect(voting.voteError(card)).toHaveCount(0);
      expect(wallet.signatureRequests().map((request) => request.outcome)).toEqual(["rejected", "ok"]);
      expect(fake.accepted).toHaveLength(1);
      await expectSignedForAccount(chain, {
        envelope: fake.accepted[0],
        request: wallet.signatureRequests()[1],
        me,
      });

      // The sequencer refuses the next vote: its reason in the app's words, and the buttons are usable again.
      fake.options.sequencer = () => ({
        status: 400,
        json: { error: "client_error", error_description: "no voting power" },
      });
      await voting.choiceButton(card, "Against").click();
      await expect(voting.voteError(card)).toHaveText(
        "Your Society account had no voting power at this proposal's snapshot.",
      );
      expect(fake.envelopes).toHaveLength(2);
      expect(fake.accepted).toHaveLength(1);
      for (const label of ["For", "Against", "Abstain"]) {
        await expect(voting.choiceButton(card, label)).toBeEnabled();
      }
    },
  );

  test(
    "L13: power on the old wallet only links to Snapshot for that wallet; with no power anywhere the panel says so",
    { tag: ["@edge"] },
    async ({ persona, pages, page, wallet }) => {
      const me = await persona("member");
      // The snapshot of `migrated` was taken while the wallet held the power; `none` has none at all.
      const migrated = snapshotProposal({ title: `E2E migrated ${me.address.slice(2, 8)}` });
      const none = snapshotProposal({ title: `E2E no power ${me.address.slice(2, 8)}` });
      const fake = await installSnapshotFake(page, {
        space: snapshotSpace(),
        proposals: [migrated, none],
        vp: (voter, proposalId) =>
          proposalId === migrated.id && voter === me.ownerAddress.toLowerCase() ? 1 : 0,
      });

      await pages.governance.open();
      await pages.shell.connect();
      const voting = pages.governance.proposals;

      const migratedCard = voting.proposal(migrated.title);
      const migratedPanel = voting.votePanel(migratedCard);
      await expect(migratedPanel).toHaveAttribute("data-state", "powerOnOldWallet");
      await expect(migratedPanel).toContainText(short(getAddress(me.ownerAddress)));
      await expect(voting.choiceButtons(migratedCard)).toHaveCount(0);
      await expect(voting.snapshotLink(migratedCard)).toHaveAttribute("href", proposalUrl(migrated.id));
      await expect(voting.snapshotLink(migratedCard)).toHaveAttribute("target", "_blank");

      const noneCard = voting.proposal(none.title);
      await expect(voting.votePanel(noneCard)).toHaveAttribute("data-state", "noPower");
      await expect(voting.votePanel(noneCard)).toContainText(
        "Your Society account has no voting power on this proposal.",
      );
      await expect(voting.choiceButtons(noneCard)).toHaveCount(0);
      await expect(voting.snapshotLink(noneCard)).toHaveAttribute("href", proposalUrl(none.id));

      // vp was asked for both S and the wallet, and nothing was signed or sent.
      const vpVoters = fake.hubRequests
        .filter((request) => request.operationName === "SnapshotVp")
        .map((request) => String(request.variables.voter).toLowerCase());
      expect(vpVoters).toContain(me.address.toLowerCase());
      expect(vpVoters).toContain(me.ownerAddress.toLowerCase());
      expect(fake.envelopes).toHaveLength(0);
      expect(wallet.signatureRequests()).toHaveLength(0);
    },
  );

  test(
    "L14: a hub that does not know the space shows the proposals as unavailable, with links to Snapshot",
    { tag: ["@edge"] },
    async ({ persona, pages, page, network }) => {
      const me = await persona("governor");
      const fake = await installSnapshotFake(page, { space: null, proposals: [], vp: powerOn(me.address) });

      await pages.governance.open();
      // Connected, so a voting-power lookup would be possible if the page tried one.
      await pages.shell.connect();
      const voting = pages.governance.proposals;
      for (const space of ["governance", "spec"] as const) {
        await expect(voting.unavailable(space)).toContainText(
          "Proposals for this space aren't available in this environment.",
        );
        await expect(voting.unavailable(space).getByRole("link", { name: "Open on Snapshot →" })).toHaveAttribute(
          "href",
          space === "spec" ? SNAPSHOT_SPEC_URL : SNAPSHOT_URL,
        );
      }
      await expect(page.getByTestId("governance-proposal")).toHaveCount(0);
      expect(fake.hubRequests.map((request) => request.operationName)).not.toContain("SnapshotVp");
      expectNoRealSnapshotTraffic(network.blocked);
    },
  );

  test(
    "L14: when the hub cannot be reached the sections offer Retry, and the rest of the page is unaffected",
    { tag: ["@edge"] },
    async ({ pages, page, network, browserErrors }) => {
      // No fake: the hermetic network rules abort the hub requests.
      const content = new GovernanceContent(page);
      await pages.governance.open();
      const voting = pages.governance.proposals;

      await expect(voting.retryButton("governance")).toBeVisible();
      await expect(voting.retryButton("spec")).toBeVisible();
      await expect(pages.governance.governors.section).toBeVisible();
      await expect(content.snapshotLink).toHaveAttribute("href", SNAPSHOT_URL);
      await expect(content.specSnapshotLink).toHaveAttribute("href", SNAPSHOT_SPEC_URL);

      // The page asked the configured (non-existent) hub, never a real Snapshot host.
      const snapshotRequests = network.blocked.filter((url) => url.includes("snapshot"));
      expect(snapshotRequests.length).toBeGreaterThan(0);
      for (const url of snapshotRequests) expect(new URL(url).hostname).toMatch(/(^|\.)snapshot\.invalid$/);
      expect(snapshotRequests.some((url) => url.startsWith("https://hub.snapshot.invalid/"))).toBe(true);
      expect(browserErrors.filter((error) => error.startsWith("pageerror:"))).toEqual([]);
    },
  );

  test(
    "L14: a space on another network is read-only and links to Snapshot",
    { tag: ["@edge"] },
    async ({ persona, pages, page }) => {
      const me = await persona("governor");
      const proposal = snapshotProposal({ network: "1" });
      const fake = await installSnapshotFake(page, {
        space: snapshotSpace({ network: "1" }),
        proposals: [proposal],
        vp: powerOn(me.address),
      });

      await pages.governance.open();
      // A connected Governor with power: only the network rules the vote out,
      // so no voting-power lookup may happen.
      await pages.shell.connect();
      const voting = pages.governance.proposals;
      const card = voting.proposal(proposal.title);
      await expect(voting.votePanel(card)).toHaveAttribute("data-state", "readOnly");
      await expect(voting.choiceButtons(card)).toHaveCount(0);
      await expect(voting.snapshotLink(card)).toHaveAttribute("href", proposalUrl(proposal.id));
      expect(fake.hubRequests.map((request) => request.operationName)).not.toContain("SnapshotVp");
      expect(fake.envelopes).toHaveLength(0);
    },
  );
});
