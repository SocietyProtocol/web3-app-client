import { randomBytes } from "node:crypto";
import { decodeFunctionData, type Address, type Hex } from "viem";
import { SocietyProtocolBadgesABI } from "../../../src/abis/SocietyProtocolBadges";
import { generateReferralCode } from "../../../src/utils/referralCode";
import { BADGES_ADDRESS } from "../../env/hermetic";
import { expect, test, type Persona } from "../../fixtures";
import type { Chain } from "../../support/chain/chain";
import { asked, expectOwnerSentDirectly } from "../../support/write-route";

/**
 * O9: the gas label next to the button on the accept-invitation form.
 * Currently all writes are wallet-paid unless gas-drip sponsorship is enabled.
 */

const SECONDS_PER_DAY = 24 * 60 * 60;
const PAID_WITH_FEE = /^Paid by your wallet, about\s*(< \$0\.01|\$\d[\d,]*(\.\d+)?)\s*$/;

async function referralCodeFor(chain: Chain, inviter: Persona, invitee: Address): Promise<Hex> {
  const [, name, version, chainId, verifyingContract] = await chain.read("eip712Domain");
  const nonce = BigInt(`0x${randomBytes(32).toString("hex")}`);
  const expiry = BigInt(Math.floor(Date.now() / 1000) + SECONDS_PER_DAY);
  const signature = await inviter.account.signTypedData({
    domain: { name, version, chainId: Number(chainId), verifyingContract },
    types: {
      Invite: [
        { name: "inviter", type: "address" },
        { name: "invitee", type: "address" },
        { name: "nonce", type: "uint256" },
        { name: "expiry", type: "uint256" },
      ],
    },
    primaryType: "Invite",
    message: { inviter: inviter.address, invitee, nonce, expiry },
  });
  return generateReferralCode(signature, inviter.address, nonce, expiry);
}

test.describe("the gas label", () => {
  test(
    "O9: accepting an invitation shows the wallet-paid gas label and sends acceptInvite directly",
    { tag: ["@core", "@owner-tx"] },
    async ({ persona, actor, pages, page, wallet, chain }) => {
      const [me, inviter] = await Promise.all([persona("fundedMember"), actor("member")]);
      const code = await referralCodeFor(chain, inviter, me.address);
      expect(code).toHaveLength(300);

      const codeInput = page.getByPlaceholder("Paste or enter a referral code");
      const acceptButton = page.getByRole("button", { name: "Accept Invitation", exact: true });
      const gasLabel = page.getByTestId("transaction-gas-estimate");

      await page.goto("/referrals");
      await pages.shell.connect();

      // No label while there is nothing to send.
      await expect(codeInput).toHaveValue("");
      await expect(acceptButton).toBeDisabled();
      await expect(gasLabel).toHaveCount(0);

      // With a code that can be accepted, the button is usable and the
      // label shows the wallet-paid gas estimate.
      await codeInput.fill(code);
      await expect(acceptButton).toBeEnabled();
      await expect(gasLabel).toHaveText(PAID_WITH_FEE);
      // Showing the price asked the wallet for nothing.
      expect(wallet.signatureRequests()).toHaveLength(0);
      expect(wallet.sendTransactionRequests()).toHaveLength(0);

      const balanceBefore = await chain.balance(me.address);
      expect(balanceBefore).toBeGreaterThan(BigInt(0));
      wallet.clearRequests();
      await acceptButton.click();
      await expect(pages.shell.transactionToast("success")).toHaveText("Invitation accepted successfully", {
        timeout: 60_000,
      });
      await expect(pages.shell.toast("error")).toHaveCount(0);

      await expectOwnerSentDirectly({ wallet, chain }, { persona: me, to: BADGES_ADDRESS, balanceBefore });
      const call = decodeFunctionData({
        abi: SocietyProtocolBadgesABI,
        data: asked(wallet.sendTransactionRequests()[0]).data!,
      });
      expect(call.functionName).toBe("acceptInvite");
      const invitees = await chain.read("getInvitees", [inviter.address]);
      expect(invitees.map((invitee) => invitee.toLowerCase())).toEqual([me.address.toLowerCase()]);
    },
  );
});
