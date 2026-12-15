import { expect, test } from "../../fixtures";
import { signInvite } from "../../support/builders/referrals";

test.describe("onboarding optional referral code", () => {
  test(
    "R5: malformed or wrong-wallet referral code blocks Next; valid referral code creates profile and completes post-profile invite acceptance",
    { tag: ["@core", "@owner-tx"] },
    async ({ persona, actor, pages, page, chain }) => {
      const [me, inviter, stranger] = await Promise.all([
        persona("newFunded"),
        actor("member"),
        actor("new"),
      ]);

      await pages.onboarding.open();
      await pages.shell.connect();
      await pages.onboarding.start();
      await pages.onboarding.fill({
        name: `Ref ${me.address.slice(2, 8)}`,
        bio: "Testing invite setup.",
      });
      await expect(pages.onboarding.nextButton).toBeEnabled();

      // Malformed referral code shows an error and disables Next.
      await pages.onboarding.referralInput.fill("0xnotavalidreferralcode");
      await expect(pages.onboarding.form).toContainText("Invalid referral code format.");
      await expect(pages.onboarding.nextButton).toBeDisabled();

      // A referral code issued for a DIFFERENT wallet is rejected.
      const wrongWalletCode = await signInvite(chain, {
        inviter: inviter.account,
        invitee: stranger.address,
      });
      await pages.onboarding.referralInput.fill(wrongWalletCode.code);
      await expect(pages.onboarding.form).toContainText(
        "This referral code was not issued for your connected wallet.",
      );
      await expect(pages.onboarding.nextButton).toBeDisabled();

      // A valid referral code issued for the connected wallet unlocks Next and shows on Review.
      const validCode = await signInvite(chain, {
        inviter: inviter.account,
        invitee: me.address,
      });
      await pages.onboarding.referralInput.fill(validCode.code);
      await expect(pages.onboarding.nextButton).toBeEnabled();

      await pages.onboarding.toReview();
      await expect(pages.onboarding.referralSummary).toBeVisible();

      // Submit Finish: creates profile, stays mounted for the post-profile acceptInvite
      // step, completes acceptInvite on-chain, and then transitions to the profile page!
      await pages.onboarding.submit();

      // Once both createProfile and acceptInvite confirm, onboarding closes into profile details.
      await expect(pages.onboarding.profileDetails).toBeVisible({ timeout: 90_000 });
      await expect(pages.onboarding.profileDetails).toContainText(`Ref ${me.address.slice(2, 8)}`);
      await expect(page.getByTestId("onboarding-accept-invite")).toBeHidden();
      await expect(pages.shell.toast("error")).toHaveCount(0);

      // Verify both on-chain state transitions succeeded:
      expect(await chain.profileBadgeId(me.address)).toBeGreaterThan(BigInt(0));
      expect(await chain.read("hasInvited", [inviter.address, me.address])).toBe(true);
    },
  );
});
