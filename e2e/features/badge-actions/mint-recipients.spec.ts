import { expect, test } from "../../fixtures";
import { BadgeActionsPanel } from "../../support/pages/badge-actions";

/**
 * Validation of recipient addresses on the Mint tab.
 */

test.describe("badge actions: mint recipients", () => {
  test(
    "H7: text that is not an address is refused with an error and is not taken as recipient",
    { tag: ["@edge"] },
    async ({ persona, pages, page, wallet, nextAccount }) => {
      const me = await persona("badgeMinter");
      const actions = new BadgeActionsPanel(page);
      const errorToast = (text: string) => pages.shell.toast("error").filter({ hasText: text });

      await pages.badge.open(me.badge!.id);
      await pages.shell.connect();
      await pages.badge.openMintTab();
      wallet.clearRequests();

      // Single mode: a word, and something that only starts like an address.
      await pages.badge.setMintRecipient("not-an-address");
      await expect(errorToast("Invalid address (not-an-address)")).toBeVisible();
      await pages.badge.setMintRecipient("0x1234");
      await expect(errorToast("Invalid address (0x1234)")).toBeVisible();
      await expect(pages.badge.mintSubmit).toBeDisabled();
      await expect(pages.badge.mintSubmit).toHaveText("Mint Badge");
      await expect(pages.badge.mintExistingHolderWarning).toHaveCount(0);

      // Batch mode: the same refusal, and no chip.
      await actions.mintMode("Batch").click();
      await actions.addBatchRecipient("0xnot-hex-at-all");
      await expect(errorToast("Invalid address (0xnot-hex-at-all)")).toBeVisible();
      await expect(actions.recipientChipRemoveButtons).toHaveCount(0);
      await expect(pages.badge.mintSubmit).toBeDisabled();

      // The field still works: a real address is taken.
      await actions.addBatchRecipient(nextAccount().address);
      await expect(actions.recipientChipRemoveButtons).toHaveCount(1);
      await expect(pages.badge.mintSubmit).toBeEnabled();

      // Nothing was asked of the wallet or sent anywhere.
      expect(wallet.signatureRequests()).toHaveLength(0);
      expect(wallet.sendTransactionRequests()).toHaveLength(0);
    },
  );
});
