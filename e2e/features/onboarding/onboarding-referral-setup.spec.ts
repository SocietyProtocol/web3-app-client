import { expect, test } from "../../fixtures";
import { signInvite } from "../../support/builders/referrals";

test.describe("onboarding optional referral code", () => {
  test(
    "R5: malformed or wrong-wallet referral code blocks Next; valid referral code carries into Review",
    { tag: ["@core"] },
    async ({ persona, actor, pages, chain }) => {
      const [me, inviter, stranger] = await Promise.all([
        persona("newFunded"),
        actor("member"),
        actor("new"),
      ]);

      await pages.onboarding.open();
      await pages.shell.connect();
      await pages.onboarding.start();
      await pages.onboarding.fill({ name: "Referral Tester", bio: "Testing invite setup." });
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
    },
  );
});
