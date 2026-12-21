import { decodeFunctionData, isAddressEqual, type Address, type Hex } from "viem";
import { SocietyProtocolBadgesABI } from "../../../src/abis/SocietyProtocolBadges";
import { BADGES_ADDRESS } from "../../env/hermetic";
import { expect, test } from "../../fixtures";
import {
  inviteExpiry,
  seedInvitation,
  signInvite,
  type Invite,
} from "../../support/builders/referrals";
import { ReferralsPage } from "../../support/pages/referrals";
import { asked, expectOwnerSentDirectly } from "../../support/write-route";

/** The transaction called acceptInvite on the badges contract with exactly this invitation. */
function expectAcceptInviteTx(data: Hex, invite: Invite) {
  const call = decodeFunctionData({ abi: SocietyProtocolBadgesABI, data });
  expect(call.functionName).toBe("acceptInvite");
  const [inviter, nonce, expiry, signature] = call.args as [Address, bigint, bigint, Hex];
  expect(isAddressEqual(inviter, invite.inviter)).toBe(true);
  expect(nonce).toBe(invite.nonce);
  expect(expiry).toBe(invite.expiry);
  expect(signature.toLowerCase()).toBe(invite.signature.toLowerCase());
}

test.describe("accepting an invitation", () => {
  test(
    "E5: a member accepts an invitation; the profile then names the referrer and the accept form is gone",
    { tag: ["@smoke", "@owner-tx"] },
    async ({ persona, actor, pages, page, wallet, chain, subgraph }) => {
      const inviter = await actor("member");
      const me = await persona("fundedMember");
      const invite = await signInvite(chain, { inviter: inviter.account, invitee: me.address });
      expect(await chain.read("hasInvited", [inviter.address, me.address])).toBe(false);

      // The profile says so, and leads to the referrals page.
      await pages.profile.open();
      await pages.shell.connect();
      await expect(pages.profile.details.getByText("Not referred by anyone")).toBeVisible();
      await pages.profile.details.getByRole("link", { name: "Manage referrals" }).click();
      await expect(page).toHaveURL(/\/referrals$/);

      const referrals = new ReferralsPage(page);
      await referrals.codeInput.fill(invite.code);
      await expect(referrals.acceptButton).toBeEnabled();
      await expect(referrals.simulationError).toHaveCount(0);

      const balanceBefore = await chain.balance(me.address);
      wallet.clearRequests();
      await referrals.acceptButton.click();

      // The app reports success, and the accept form goes away: an account is
      // referred once. Generating codes stays possible.
      await expect(pages.shell.transactionToast("success")).toBeVisible({ timeout: 60_000 });
      await expect(pages.shell.transactionToast("success")).toContainText("Invitation accepted successfully");
      await expect(referrals.acceptForm).toHaveCount(0);
      await expect(referrals.addressInput).toBeVisible();
      await expect(pages.shell.toast("error")).toHaveCount(0);

      await expectOwnerSentDirectly({ wallet, chain }, { persona: me, to: BADGES_ADDRESS, balanceBefore });
      expectAcceptInviteTx(asked(wallet.sendTransactionRequests()[0]).data!, invite);

      // On chain the inviter has invited me, and the invitation cannot be used again.
      expect(await chain.read("hasInvited", [inviter.address, me.address])).toBe(true);
      expect(await chain.read("usedNonces", [inviter.address, invite.nonce])).toBe(true);
      const invitees = await chain.read("getInvitees", [inviter.address]);
      expect(invitees.some((invitee) => isAddressEqual(invitee, me.address))).toBe(true);
      expect((await subgraph.entity("User", me.address))?.invitedBy).toBe(inviter.address.toLowerCase());

      // Back on the profile, "Referred by" names the inviter.
      await referrals.backButton.click();
      await expect(page).toHaveURL(/\/profile/);
      await expect(pages.profile.details).toBeVisible();
      await expect(pages.profile.details.getByText("Not referred by anyone")).toHaveCount(0);
      const referredBy = pages.profile.details.getByRole("link", {
        name: `User profile link for ${inviter.profile!.name}`,
      });
      await expect(referredBy).toBeVisible();
      await expect(referredBy).toHaveAttribute("href", `/user/${inviter.address.toLowerCase()}`);
    },
  );

  test(
    "E5: a wallet without a profile accepts an invitation without creating a profile",
    { tag: ["@core", "@owner-tx"] },
    async ({ persona, actor, pages, page, wallet, chain, subgraph }) => {
      const inviter = await actor("member");
      const me = await persona("newFunded");
      const invite = await signInvite(chain, { inviter: inviter.account, invitee: me.address });

      const referrals = new ReferralsPage(page);
      await referrals.open();
      await pages.shell.connect();
      await referrals.codeInput.fill(invite.code);
      await expect(referrals.acceptButton).toBeEnabled();

      const balanceBefore = await chain.balance(me.address);
      wallet.clearRequests();
      await referrals.acceptButton.click();

      await expect(pages.shell.transactionToast("success")).toBeVisible({ timeout: 60_000 });
      await expect(pages.shell.transactionToast("success")).toContainText("Invitation accepted successfully");
      await expect(referrals.acceptForm).toHaveCount(0);
      await expect(referrals.addressInput).toBeVisible();
      await expect(pages.shell.toast("error")).toHaveCount(0);

      await expectOwnerSentDirectly({ wallet, chain }, { persona: me, to: BADGES_ADDRESS, balanceBefore });
      expectAcceptInviteTx(asked(wallet.sendTransactionRequests()[0]).data!, invite);

      // Accepting an invitation does not create a profile.
      expect(await chain.read("hasInvited", [inviter.address, me.address])).toBe(true);
      expect(await chain.profileBadgeId(me.address)).toBe(BigInt(0));
      expect((await subgraph.entity("User", me.address))?.invitedBy).toBe(inviter.address.toLowerCase());
    },
  );

  test(
    "E6: a code that is not a referral code, or one's own code, is refused before anything is sent",
    { tag: ["@core"] },
    async ({ persona, pages, page, wallet, chain, nextAccount }) => {
      const me = await persona("member");
      const stranger = nextAccount().address;
      const mine = await signInvite(chain, { inviter: me.account, invitee: stranger });

      const referrals = new ReferralsPage(page);
      await referrals.open();
      await pages.shell.connect();
      wallet.clearRequests();

      const badFormat = "Invalid referral code format.";
      const ownCode = "You cannot use your own referral code.";

      await referrals.codeInput.fill("not a referral code");
      await expect(referrals.codeMessage(badFormat)).toBeVisible();
      await expect(referrals.acceptButton).toBeDisabled();

      await referrals.codeInput.fill(mine.code);
      await expect(referrals.codeMessage(ownCode)).toBeVisible();
      await expect(referrals.codeMessage(badFormat)).toHaveCount(0);
      await expect(referrals.acceptButton).toBeDisabled();

      // Hex, but one byte short of a code.
      await referrals.codeInput.fill(mine.code.slice(0, -2));
      await expect(referrals.codeMessage(badFormat)).toBeVisible();
      await expect(referrals.codeMessage(ownCode)).toHaveCount(0);
      await expect(referrals.acceptButton).toBeDisabled();

      expect(wallet.signatureRequests()).toHaveLength(0);
      expect(wallet.sendTransactionRequests()).toHaveLength(0);
    },
  );

  test(
    "E6: a code from someone you invited is refused",
    { tag: ["@core"] },
    async ({ persona, actor, pages, page, wallet, chain, subgraph }) => {
      const friend = await actor("member");
      const me = await persona("member");
      // I invited the friend, who accepted. Now the friend sends me a code.
      await seedInvitation({ chain, subgraph }, { inviter: me, invitee: friend });
      expect(await chain.read("hasInvited", [me.address, friend.address])).toBe(true);
      const fromFriend = await signInvite(chain, { inviter: friend.account, invitee: me.address });

      const referrals = new ReferralsPage(page);
      await referrals.open();
      await pages.shell.connect();
      wallet.clearRequests();
      await referrals.codeInput.fill(fromFriend.code);

      await expect(
        referrals.codeMessage("You cannot use a referral code from someone you have already invited."),
      ).toBeVisible();
      await expect(referrals.acceptButton).toBeDisabled();
    },
  );

  test(
    "E7: a code signed for another invitee fails the simulation as an invalid signature and cannot be sent",
    { tag: ["@core"] },
    async ({ persona, actor, pages, page, wallet, chain }) => {
      const inviter = await actor("member");
      const me = await persona("member");
      const intended = await actor("new");
      const invite = await signInvite(chain, { inviter: inviter.account, invitee: intended.address });

      const referrals = new ReferralsPage(page);
      await referrals.open();
      await pages.shell.connect();
      wallet.clearRequests();
      await referrals.codeInput.fill(invite.code);

      await expect(referrals.simulationError).toHaveText("Invalid signature");
      await expect(referrals.acceptButton).toBeDisabled();
      // The format is fine, so there is no message under the field.
      await expect(referrals.codeMessage("Invalid referral code format.")).toHaveCount(0);

      expect(wallet.signatureRequests()).toHaveLength(0);
      expect(wallet.sendTransactionRequests()).toHaveLength(0);
      expect(await chain.read("hasInvited", [inviter.address, me.address])).toBe(false);
    },
  );

  test(
    "E7: an expired code fails the simulation and cannot be sent",
    { tag: ["@core"] },
    async ({ persona, actor, pages, page, wallet, chain }) => {
      const inviter = await actor("member");
      const me = await persona("member");
      // Signed for me, by a valid inviter, but its hour has passed.
      const invite = await signInvite(chain, {
        inviter: inviter.account,
        invitee: me.address,
        expiry: inviteExpiry(-3600),
      });

      const referrals = new ReferralsPage(page);
      await referrals.open();
      await pages.shell.connect();
      wallet.clearRequests();
      await referrals.codeInput.fill(invite.code);

      await expect(referrals.simulationError).toBeVisible();
      await expect(referrals.simulationError).toHaveText(/\S/);
      await expect(referrals.acceptButton).toBeDisabled();

      expect(wallet.signatureRequests()).toHaveLength(0);
      expect(wallet.sendTransactionRequests()).toHaveLength(0);
      expect(await chain.read("hasInvited", [inviter.address, me.address])).toBe(false);
    },
  );

  test(
    "E8: a member who was already referred has no accept form, and can still generate codes",
    { tag: ["@core"] },
    async ({ persona, actor, pages, page, wallet, chain, subgraph, nextAccount }) => {
      const referrer = await actor("member");
      const me = await persona("member");
      await seedInvitation({ chain, subgraph }, { inviter: referrer, invitee: me });
      expect((await subgraph.entity("User", me.address))?.invitedBy).toBe(referrer.address.toLowerCase());

      const referrals = new ReferralsPage(page);
      await referrals.open();
      // A visitor without a wallet is offered both forms.
      await expect(referrals.acceptForm).toBeVisible();
      await pages.shell.connect();

      await expect(referrals.acceptForm).toHaveCount(0);
      await expect(referrals.codeInput).toHaveCount(0);
      await expect(referrals.heading).toBeVisible();

      // The generator is there and takes an invitee.
      await expect(referrals.addressInput).toBeVisible();
      await referrals.addressInput.fill(nextAccount().address);
      await expect(referrals.generateButton).toBeEnabled();
      await expect(referrals.acceptForm).toHaveCount(0);
      expect(wallet.signatureRequests()).toHaveLength(0);
    },
  );
});
