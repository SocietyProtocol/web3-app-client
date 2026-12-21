import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { serverRpcUrl } from "./server-rpc";

const MAINNET = 1;
const SEPOLIA = 11155111;

describe("serverRpcUrl", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_ALCHEMY_API_KEY", "");
    vi.stubEnv("E2E_RPC_URL", "");
    vi.stubEnv("E2E_HERMETIC", "");
    vi.stubEnv("NEXT_PUBLIC_ENVIRONMENT", "");
    vi.stubEnv("NEXT_PUBLIC_E2E_BUILD", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns the public fallback RPC when no Alchemy key is set", () => {
    expect(serverRpcUrl(MAINNET)).toBe("https://ethereum-rpc.publicnode.com");
    expect(serverRpcUrl(SEPOLIA)).toBe("https://ethereum-sepolia-rpc.publicnode.com");
  });

  it("returns the Alchemy RPC when NEXT_PUBLIC_ALCHEMY_API_KEY is set", () => {
    vi.stubEnv("NEXT_PUBLIC_ALCHEMY_API_KEY", "test_key");
    expect(serverRpcUrl(MAINNET)).toBe("https://eth-mainnet.g.alchemy.com/v2/test_key");
    expect(serverRpcUrl(SEPOLIA)).toBe("https://eth-sepolia.g.alchemy.com/v2/test_key");
  });

  it("returns undefined for unsupported chain IDs", () => {
    expect(serverRpcUrl(137)).toBeUndefined();
    vi.stubEnv("NEXT_PUBLIC_ALCHEMY_API_KEY", "test_key");
    expect(serverRpcUrl(137)).toBeUndefined();
  });

  it("honours E2E_RPC_URL only when hermetic e2e mode is active", () => {
    vi.stubEnv("E2E_RPC_URL", "http://127.0.0.1:8545");
    vi.stubEnv("NEXT_PUBLIC_ALCHEMY_API_KEY", "test_key");

    // Ignored without the hermetic flags + build marker.
    expect(serverRpcUrl(SEPOLIA)).toBe("https://eth-sepolia.g.alchemy.com/v2/test_key");

    vi.stubEnv("E2E_HERMETIC", "1");
    vi.stubEnv("NEXT_PUBLIC_ENVIRONMENT", "development");
    vi.stubEnv("NEXT_PUBLIC_E2E_BUILD", "1");
    expect(serverRpcUrl(SEPOLIA)).toBe("http://127.0.0.1:8545");
    expect(serverRpcUrl(MAINNET)).toBe("http://127.0.0.1:8545");
  });
});
