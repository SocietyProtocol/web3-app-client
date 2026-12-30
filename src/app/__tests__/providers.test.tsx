import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import type { QueryClient } from "@tanstack/react-query";

// Providers is called as a plain function, outside a render.
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useEffect: () => {},
}));
vi.mock("@/lib/wagmi", () => ({ wagmiConfig: {}, initializeWagmiWatcher: () => {} }));
vi.mock("wagmi", () => ({ WagmiProvider: () => null }));
vi.mock("@rainbow-me/rainbowkit", () => ({ RainbowKitProvider: () => null, darkTheme: () => ({}) }));
vi.mock("@/theme/theme", () => ({ theme: { palette: { primary: {} } } }));
vi.mock("@/components/Avatar/Avatar", () => ({ Avatar: () => null }));
vi.mock("@/components/WalletConnectAutoConnectFix", () => ({ WalletConnectAutoConnectFix: () => null }));

import { Providers } from "../providers";

const renderedClient = () =>
  (Providers({ children: null }) as ReactElement<{ client: QueryClient }>).props.client;

describe("Providers on the server", () => {
  it("gives every page view a cache of its own, so that what one page loaded is not kept for good", () => {
    renderedClient().setQueryData(["badge", "91"], "a large badge");
    expect(renderedClient().getQueryData(["badge", "91"])).toBeUndefined();
  });
});
