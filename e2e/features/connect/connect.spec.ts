import { expect, test } from "../../fixtures";
import { ConnectWalletPage, onlyRainbowAddress } from "../../support/pages/connect-wallet";

test.describe("wallet connection", () => {
  test(
    "B-1: connect through the picker; the header shows the connected wallet address",
    { tag: ["@smoke"] },
    async ({ page, pages, wallet }) => {
      const connect = new ConnectWalletPage(page);
      await pages.shell.goto("/");
      await expect(pages.shell.connectButton).toBeVisible();
      expect(wallet.isConnected).toBe(false);

      await pages.shell.connectButton.click();
      await expect(pages.shell.walletOption).toBeVisible();
      await pages.shell.walletOption.click();

      await expect(pages.shell.accountButton).toBeVisible();
      await expect(pages.shell.connectButton).toBeHidden();
      expect(wallet.isConnected).toBe(true);
      expect(wallet.requestsOf("eth_requestAccounts")).toHaveLength(1);
      await expect(connect.accountButton).toHaveText(onlyRainbowAddress(wallet.address));

      // Clicking the header button opens RainbowKit's account dialog for this wallet.
      await connect.accountButton.click();
      await expect(connect.dialog).toBeVisible();
      await expect(connect.disconnectButton).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(connect.dialog).toBeHidden();

      // Connecting asks for no signature and sends nothing.
      expect(wallet.signatureRequests()).toHaveLength(0);
      expect(wallet.sendTransactionRequests()).toHaveLength(0);
    },
  );

  test.describe("a wallet RainbowKit does not know", () => {
    test.use({ walletIdentity: "generic" });

    test(
      "B-1: an EIP-6963 wallet is discovered, listed in the picker and connects",
      { tag: ["@core"] },
      async ({ page, pages, wallet }) => {
        const connect = new ConnectWalletPage(page);
        await pages.shell.goto("/");
        await pages.shell.connectButton.click();
        // Listed only because the page announced it through EIP-6963.
        await expect(pages.shell.walletOption).toBeVisible();
        await expect(pages.shell.walletOption).toContainText("E2E Test Wallet");
        await pages.shell.walletOption.click();

        await expect(pages.shell.accountButton).toBeVisible();
        await expect(connect.accountButton).toHaveText(onlyRainbowAddress(wallet.address));
        expect(wallet.requestsOf("eth_requestAccounts")).toHaveLength(1);
      },
    );
  });
});
