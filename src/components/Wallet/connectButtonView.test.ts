import { describe, expect, it } from "vitest";
import { connectButtonView } from "./connectButtonView";

const settled = {
  mounted: true,
  wagmiReady: true,
  hasAccount: false,
  userLoading: false,
};

describe("connectButtonView", () => {
  it("offers Connect once wagmi has settled with no wallet", () => {
    expect(connectButtonView(settled)).toBe("connect");
  });

  it("shows a placeholder before RainbowKit has mounted", () => {
    expect(connectButtonView({ ...settled, mounted: false })).toBe("skeleton");
  });

  it("does not offer Connect while wagmi reconnects a wallet (B-4)", () => {
    // RainbowKit is mounted but reports no account until the reconnect ends.
    expect(connectButtonView({ ...settled, wagmiReady: false })).toBe(
      "skeleton",
    );
  });

  it("shows a placeholder while the user profile is loading", () => {
    expect(
      connectButtonView({ ...settled, hasAccount: true, userLoading: true }),
    ).toBe("skeleton");
  });

  it("shows the account once the wallet and its user are ready", () => {
    expect(connectButtonView({ ...settled, hasAccount: true })).toBe("account");
  });
});
