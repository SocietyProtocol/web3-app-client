import { decodeFunctionData, encodeFunctionData, type Address, type Hex } from "viem";
import { SocietyProtocolBadgesABI } from "../../../src/abis/SocietyProtocolBadges";
import { BADGES_ADDRESS } from "../../env/hermetic";
import { expect, test } from "../../fixtures";
import { reachReview } from "../../support/flows/onboarding";
import {
  asked,
  expectOwnerSentDirectly,
  expectedCost,
  feeInUsd,
} from "../../support/write-route";

/**
 * Who pays, as the page tells the user before and during a write.
 *
 * Next to a write's button, a line says who pays: "Paid by your wallet,
 * about $X" (all writes are owner-paid unless gas-drip sponsorship is enabled).
 * While the fee is being estimated, the line is absent: the page never
 * calls a write free before it knows. While the wallet is open, the pending
 * toast asks to confirm the transaction.
 */

const CONFIRM_PROMPT = "Please confirm the transaction in your wallet";
/** "Paid by your wallet, about $0.0123" or "..., about < $0.01". */
const PAID_WITH_FEE = /^Paid by your wallet, about\s*(< \$0\.01|\$\d[\d,]*(\.\d+)?)\s*$/;
/** Anything that tells the user a write costs them nothing. */
const CLAIMS_FREE = /Free - Society covers gas|Free - you only sign|It's free/;

/** mintToMultiple([recipient], badgeId, 1, "0x"): the call the Mint tab makes. */
function mintCall(badgeId: bigint, recipient: Address): Hex {
  return encodeFunctionData({
    abi: SocietyProtocolBadgesABI,
    functionName: "mintToMultiple",
    args: [[recipient], badgeId, BigInt(1), "0x"],
  });
}

test.describe("who pays, as the page says it", () => {
  test(
    "O16: creating a profile is labelled as paid by the wallet, and the wallet is asked to confirm a transaction",
    { tag: ["@smoke", "@owner-tx"] },
    async ({ persona, pages, wallet, chain, seenText }) => {
      const me = await reachReview({ persona, pages, kind: "newFunded" });

      // Before the click: the label next to Finish, worked out without
      // asking the wallet for anything.
      await expect(pages.shell.paymentLabel).toHaveText(PAID_WITH_FEE);
      expect(wallet.signatureRequests()).toHaveLength(0);
      expect(wallet.sendTransactionRequests()).toHaveLength(0);

      const balanceBefore = await chain.balance(me.address);
      const uploadSignature = wallet.holdNext("signature");
      const txPrompt = wallet.holdNext("transaction");
      wallet.clearRequests();
      await pages.onboarding.submit();
      await uploadSignature.requested;
      uploadSignature.approve();

      // While the wallet asks to confirm the transaction, the page says so.
      await txPrompt.requested;
      await expect(pages.shell.transactionToast("pending")).toHaveText(CONFIRM_PROMPT);
      await expect(pages.onboarding.submitButton).toHaveText("Signing transaction...");
      await expect(pages.onboarding.submitButton).toBeDisabled();
      txPrompt.approve();

      await expect(pages.shell.transactionToast("success")).toBeVisible({ timeout: 60_000 });
      await expect(pages.profile.details).toContainText("Onboarding Test");

      // One upload signature, one direct createProfile transaction paid by the wallet.
      await expectOwnerSentDirectly(
        { wallet, chain },
        { persona: me, to: BADGES_ADDRESS, balanceBefore, signatures: 1 },
      );
      const call = decodeFunctionData({
        abi: SocietyProtocolBadgesABI,
        data: asked(wallet.sendTransactionRequests()[0]).data!,
      });
      expect(call.functionName).toBe("createProfile");
      expect(await chain.profileBadgeId(me.address)).toBeGreaterThan(BigInt(0));

      expect(await seenText.matching(CLAIMS_FREE)).toEqual([]);
    },
  );

  test(
    "O17: a mint is labelled as paid by the wallet with its fee, and the wallet is asked to confirm a transaction",
    { tag: ["@core", "@owner-tx"] },
    async ({ persona, actor, pages, wallet, chain, seenText }) => {
      const [me, recipient] = await Promise.all([persona("badgeMinter"), actor("member")]);
      const badge = me.badge!;
      const balanceBefore = await chain.balance(me.address);

      await pages.badge.open(badge.id);
      await pages.shell.connect();
      await pages.badge.openMintTab();
      await pages.badge.setMintRecipient(recipient.address);
      await expect(pages.badge.mintSubmit).toBeEnabled();

      // The label names who pays and what: the fee of the wallet's direct
      // transaction to the badges contract, in USD.
      const cost = await expectedCost(chain, {
        from: me.address,
        to: BADGES_ADDRESS,
        data: mintCall(badge.id, recipient.address),
      });
      await expect(pages.shell.paymentLabel).toHaveText(PAID_WITH_FEE);
      await expect(pages.shell.paymentLabel.getByLabel(await feeInUsd(chain, cost), { exact: true })).toBeVisible();

      // While the wallet is open, the page asks for a transaction, not a signature.
      const prompt = wallet.holdNext("transaction");
      wallet.clearRequests();
      await pages.badge.mintSubmit.click();
      await prompt.requested;
      await expect(pages.shell.transactionToast("pending")).toHaveText(CONFIRM_PROMPT);
      prompt.approve();

      await expect(pages.shell.transactionToast("success")).toHaveText("Badge minted successfully", { timeout: 60_000 });
      await expect(pages.shell.toast("error")).toHaveCount(0);

      await expectOwnerSentDirectly({ wallet, chain }, { persona: me, to: BADGES_ADDRESS, balanceBefore });
      expect(await chain.badgeBalance(recipient.address, badge.id)).toBe(BigInt(1));

      expect(await seenText.matching(CLAIMS_FREE)).toEqual([]);
    },
  );

  test(
    "O19: while the page works out the fee, nothing says the write is free",
    { tag: ["@edge", "@owner-tx"] },
    async ({ persona, actor, pages, page, wallet, network, seenText }) => {
      const [me, recipient] = await Promise.all([persona("badgeMinter"), actor("member")]);
      const badge = me.badge!;

      await pages.badge.open(badge.id);
      await pages.shell.connect();
      await pages.badge.openMintTab();

      // Hold both simulation (eth_call) and gas estimate (eth_estimateGas) so
      // we can deterministically inspect each loading phase without racing Anvil.
      const sim = network.holdRpc({ method: "eth_call" });
      const pricing = network.holdRpc({ method: "eth_estimateGas" });
      await pages.badge.setMintRecipient(recipient.address);
      await expect(pages.badge.mintSubmit).toHaveText("Simulating...");
      await expect.poll(() => sim.hits()).toBeGreaterThan(0);
      await expect(pages.shell.paymentLabel).toHaveCount(0);
      await expect(page.getByText(CLAIMS_FREE)).toHaveCount(0);
      sim.release();

      // While eth_estimateGas is still held, the page must never claim free.
      await expect.poll(() => pricing.hits()).toBeGreaterThan(0);
      await expect(page.getByText(CLAIMS_FREE)).toHaveCount(0);
      pricing.release();

      // Once it knows, it says the wallet pays.
      await expect(pages.badge.mintSubmit).toHaveText("Mint Badge");
      await expect(pages.shell.paymentLabel).toHaveText(PAID_WITH_FEE);

      // At no point in between did it call the mint free, and the wallet
      // was asked for nothing.
      expect(await seenText.matching(CLAIMS_FREE)).toEqual([]);
      expect(wallet.signatureRequests()).toHaveLength(0);
      expect(wallet.sendTransactionRequests()).toHaveLength(0);
    },
  );
});
