import type { Locator, Page } from "@playwright/test";

/** What the header's account button is called while the wallet is on another network. */
export const WRONG_NETWORK_LABEL = "Wrong network — click to switch";

/** An address as the app shortens it: "0x1234...abcdef" (src/utils/string.ts, six characters each side). */
export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}...${address.slice(-6)}`;
}

/** An address as RainbowKit's account.displayName shortens it: "0x12…abcd" (four characters each side, ellipsis). */
export function rainbowAddress(address: string): string {
  return `${address.slice(0, 4)}\u2026${address.slice(-4)}`;
}

/** Matches text that contains the shortened address, whatever its letter case. */
export function shortAddressPattern(address: string): RegExp {
  return new RegExp(shortAddress(address).replace(/\./g, "\\."), "i");
}

/** Matches text that is the shortened address and nothing else. */
export function onlyShortAddress(address: string): RegExp {
  return new RegExp(`^${shortAddress(address).replace(/\./g, "\\.")}$`, "i");
}

/** Matches RainbowKit's displayName for an address and nothing else. */
export function onlyRainbowAddress(address: string): RegExp {
  return new RegExp(`^${rainbowAddress(address)}$`, "i");
}

/** Matches the address in full, whatever its letter case. */
export function fullAddress(address: string): RegExp {
  return new RegExp(`^${address}$`, "i");
}

/**
 * The wallet parts of the shell that ShellPage does not cover: the
 * placeholder shown while the connection is restoring, and RainbowKit's own
 * dialogs (wallet picker, account, networks), which carry RainbowKit's `rk-`
 * test ids.
 */
export class ConnectWalletPage {
  constructor(readonly page: Page) {}

  private get header(): Locator {
    return this.page.getByRole("banner");
  }

  /** The grey placeholder in the header while the connection or profile is not known yet. */
  get headerSkeleton(): Locator {
    return this.header.getByTestId("wallet-connect-skeleton");
  }

  /** The header's account button. */
  get accountButton(): Locator {
    return this.header.getByTestId("wallet-account-button");
  }

  /** The member's picture in the account button; absent while the avatar is a plain gradient. */
  get accountAvatarImage(): Locator {
    return this.accountButton.getByRole("img");
  }

  // ---- RainbowKit dialogs ----------------------------------------------------

  /** Whichever RainbowKit dialog is open: the wallet picker, the account dialog or the network list. */
  get dialog(): Locator {
    return this.page.getByRole("dialog");
  }

  /** "Copy Address" in RainbowKit's account dialog. */
  get copyAddressButton(): Locator {
    return this.dialog.getByRole("button", { name: /Copy Address|Copied/i });
  }

  /** "Disconnect" in RainbowKit's account dialog. */
  get disconnectButton(): Locator {
    return this.page.getByTestId("rk-disconnect-button");
  }

  /** A network in RainbowKit's "Switch Networks" dialog. */
  chainOption(chainId: number): Locator {
    return this.page.getByTestId(`rk-chain-option-${chainId}`);
  }

  /** Header account button, then "Disconnect" in RainbowKit's account dialog. */
  async disconnectThroughSettings() {
    await this.accountButton.click();
    await this.disconnectButton.click();
  }

  /** What the browser's clipboard holds. The context needs the clipboard-read permission. */
  readClipboard(): Promise<string> {
    return this.page.evaluate(() => navigator.clipboard.readText());
  }
}
