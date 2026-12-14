import { decodeFunctionData } from "viem";
import { SocietyProtocolBadgesABI } from "../../../src/abis/SocietyProtocolBadges";
import { BADGES_ADDRESS } from "../../env/hermetic";
import { expect, test } from "../../fixtures";
import { cidOf } from "../../support/backends/s3";
import { asked, expectOwnerSentDirectly } from "../../support/write-route";

/** "0x1234...abcdef", the way the app shortens an address in headings and cards. */
function shortened(address: string) {
  return `${address.slice(0, 6)}...${address.slice(-6)}`;
}

test.describe("onboarding", () => {
  test("C1: /profile without a wallet asks to connect", { tag: ["@smoke"] }, async ({ pages }) => {
    await pages.onboarding.open();
    await expect(pages.shell.connectPrompt).toBeVisible();
    await expect(pages.onboarding.setupPrompt).toBeHidden();
    await expect(pages.onboarding.profileDetails).toBeHidden();
  });

  test(
    "C2: a wallet without a profile is offered the setup, which opens the wizard for its address",
    { tag: ["@smoke"] },
    async ({ persona, pages, page, wallet }) => {
      const me = await persona("new");
      await pages.onboarding.open();
      await pages.shell.connect();

      await expect(pages.onboarding.setupPrompt).toBeVisible();
      await expect(pages.onboarding.profileDetails).toBeHidden();
      await pages.onboarding.start();
      await expect(page).toHaveURL(/setupOpen=true/);
      await expect(pages.onboarding.nameInput).toBeVisible();
      await expect(pages.onboarding.nameInput).toHaveValue("");
      await expect(pages.onboarding.bioInput).toHaveValue("");

      await expect(pages.onboarding.accountHeading).toHaveText(`Account details ${shortened(me.address)}`, {
        ignoreCase: true,
      });

      // Looking at the wizard costs nothing: nothing is signed or sent.
      expect(wallet.signatureRequests()).toHaveLength(0);
      expect(wallet.sendTransactionRequests()).toHaveLength(0);
    },
  );

  test(
    "C16: the wizard open in the URL stays open when a reload restores the connection",
    { tag: ["@edge"] },
    async ({ persona, pages, page }) => {
      await persona("new");
      await pages.onboarding.open();
      await pages.shell.connect();
      await expect(pages.onboarding.setupPrompt).toBeVisible();

      await page.goto("/profile?setupOpen=true");
      await expect(pages.shell.accountButton).toBeVisible();
      // A reset of setupOpen is a URL write that nuqs applies up to about
      // 150 ms after the address changed: wait until none is pending, so
      // that the checks below see the state after any such write and cannot
      // pass on the state before it.
      await pages.onboarding.waitForUrlWritesToSettle();

      await expect(page).toHaveURL(/setupOpen=true/);
      await expect(pages.onboarding.form).toBeVisible();
    },
  );

  test(
    "C3: a new user creates a profile by sending createProfile directly from their wallet",
    { tag: ["@smoke", "@owner-tx"] },
    async ({ persona, pages, wallet, chain, s3, subgraph }) => {
      const me = await persona("newFunded");
      const name = `Ada ${me.address.slice(2, 8)}`;
      const bio = "Made by the onboarding test.";

      expect(await chain.profileBadgeId(me.address)).toBe(BigInt(0));
      expect(await subgraph.entity("User", me.address)).toBeNull();

      await pages.onboarding.open();
      await pages.shell.connect();
      await pages.onboarding.start();
      await pages.onboarding.fill({ name, bio });
      await pages.onboarding.toReview();
      await expect(pages.onboarding.review).toContainText(name);
      await expect(pages.onboarding.review).toContainText(bio);
      await expect(pages.onboarding.review.getByTitle(me.address)).toHaveText(shortened(me.address), {
        ignoreCase: true,
      });

      const balanceBefore = await chain.balance(me.address);
      wallet.clearRequests();
      await pages.onboarding.submit();

      // The app reports success and swaps the wizard for the profile.
      await expect(pages.shell.transactionToast("success")).toBeVisible({ timeout: 60_000 });
      await expect(pages.onboarding.profileDetails).toBeVisible();
      await expect(pages.onboarding.profileDetails).toContainText(name);
      await expect(pages.onboarding.profileDetails).toContainText(bio);
      await expect(pages.onboarding.form).toBeHidden();
      await expect(pages.shell.toast("error")).toHaveCount(0);

      // The wallet signed the upload authentication and sent createProfile directly.
      await expectOwnerSentDirectly(
        { wallet, chain },
        { persona: me, to: BADGES_ADDRESS, balanceBefore, signatures: 1 },
      );
      const sent = asked(wallet.sendTransactionRequests()[0]);
      const call = decodeFunctionData({ abi: SocietyProtocolBadgesABI, data: sent.data! });
      expect(call.functionName).toBe("createProfile");

      // On chain the profile badge belongs to the wallet.
      const badgeId = await chain.profileBadgeId(me.address);
      expect(badgeId).toBeGreaterThan(BigInt(0));
      expect(await chain.badgeBalance(me.address, badgeId)).toBe(BigInt(1));
      expect(await chain.read("isProfileBadge", [badgeId])).toBe(true);

      // The token URI on chain is the metadata the app pinned, and it is the
      // URI the transaction carried.
      const uri = await chain.read("uri", [badgeId]);
      expect(call.args).toEqual([uri]);
      expect(await s3.getJson(cidOf(uri))).toMatchObject({ name, bio, imageUrl: null });
    },
  );

  test(
    "C4: creating a profile and then editing it updates the same profile badge",
    { tag: ["@core", "@owner-tx"] },
    async ({ persona, pages, wallet, chain, s3 }) => {
      const me = await persona("newFunded");
      const name = `Grace ${me.address.slice(2, 8)}`;

      // First save: createProfile through the wizard.
      await pages.onboarding.open();
      await pages.shell.connect();
      await pages.onboarding.start();
      await pages.onboarding.fill({ name, bio: "First version." });
      await pages.onboarding.toReview();
      const balanceBeforeCreate = await chain.balance(me.address);
      wallet.clearRequests();
      await pages.onboarding.submit();
      await expect(pages.shell.transactionToast("success")).toBeVisible({ timeout: 60_000 });
      await expect(pages.profile.details).toContainText(name);
      // Toasts go away by themselves. Wait for this one, so that the success
      // toast further down can only be the second save's.
      await expect(pages.shell.transactionToast("success")).toHaveCount(0);

      await expectOwnerSentDirectly(
        { wallet, chain },
        { persona: me, to: BADGES_ADDRESS, balanceBefore: balanceBeforeCreate, signatures: 1 },
      );
      const firstCall = decodeFunctionData({
        abi: SocietyProtocolBadgesABI,
        data: asked(wallet.sendTransactionRequests()[0]).data!,
      });
      expect(firstCall.functionName).toBe("createProfile");
      const badgeId = await chain.profileBadgeId(me.address);
      expect(badgeId).toBeGreaterThan(BigInt(0));
      const firstUri = await chain.read("uri", [badgeId]);

      // Second save: the member edits the profile.
      const newName = `${name} II`;
      const newBio = "Second version.";
      await pages.profile.startEditing();
      await expect(pages.profile.editNameInput).toHaveValue(name);
      await expect(pages.profile.editBioInput).toHaveValue("First version.");
      // Nothing changed yet, so there is nothing to save.
      await expect(pages.profile.saveButton).toBeDisabled();
      await pages.profile.editNameInput.fill(newName);
      await pages.profile.editBioInput.fill(newBio);

      const balanceBeforeEdit = await chain.balance(me.address);
      wallet.clearRequests();
      await pages.profile.saveButton.click();
      await expect(pages.shell.transactionToast("success")).toBeVisible({ timeout: 60_000 });
      await expect(pages.profile.editForm).toBeHidden();
      await expect(pages.profile.details).toContainText(newName);
      await expect(pages.profile.details).toContainText(newBio);
      await expect(pages.shell.toast("error")).toHaveCount(0);

      await expectOwnerSentDirectly(
        { wallet, chain },
        { persona: me, to: BADGES_ADDRESS, balanceBefore: balanceBeforeEdit, signatures: 1 },
      );
      const update = decodeFunctionData({
        abi: SocietyProtocolBadgesABI,
        data: asked(wallet.sendTransactionRequests()[0]).data!,
      });
      expect(update.functionName).toBe("updateProfileURI");

      // The same profile badge now points at the new metadata.
      expect(await chain.profileBadgeId(me.address)).toBe(badgeId);
      const secondUri = await chain.read("uri", [badgeId]);
      expect(secondUri).not.toBe(firstUri);
      expect(update.args).toEqual([badgeId, secondUri]);
      expect(await s3.getJson(cidOf(secondUri))).toMatchObject({ name: newName, bio: newBio });
    },
  );

  test(
    "C15: a member who comes back sees the profile, not the setup, also after a reload",
    { tag: ["@smoke"] },
    async ({ persona, pages, page, wallet }) => {
      const me = await persona("member", { name: "Returning Rita", bio: "Was here before." });

      await pages.onboarding.open();
      await expect(pages.shell.connectPrompt).toBeVisible();
      await pages.shell.connect();

      await expect(pages.profile.details).toBeVisible();
      await expect(pages.profile.details).toContainText("Returning Rita");
      await expect(pages.profile.details).toContainText("Was here before.");
      await expect(pages.profile.details).toContainText(`#${me.profile!.badgeId}`);
      await expect(pages.profile.details.getByTitle(me.address)).toBeVisible();
      await expect(pages.onboarding.setupPrompt).toBeHidden();
      await expect(pages.onboarding.form).toBeHidden();

      // The address of the wizard does not open it for someone who has a profile.
      await page.goto("/profile?setupOpen=true");
      await expect(pages.profile.details).toContainText("Returning Rita");
      await expect(pages.onboarding.form).toBeHidden();
      await expect(pages.onboarding.setupPrompt).toBeHidden();

      // A reload keeps the wallet connected: no picker, no connect prompt.
      const connectionsBefore = wallet.requestsOf("eth_requestAccounts").length;
      await page.reload();
      await expect(pages.shell.accountButton).toBeVisible();
      await expect(pages.profile.details).toContainText("Returning Rita");
      await expect(pages.shell.connectPrompt).toBeHidden();
      expect(wallet.requestsOf("eth_requestAccounts")).toHaveLength(connectionsBefore);

      // Coming back asks the wallet for nothing and sends nothing.
      expect(wallet.signatureRequests()).toHaveLength(0);
      expect(wallet.sendTransactionRequests()).toHaveLength(0);
    },
  );
});
