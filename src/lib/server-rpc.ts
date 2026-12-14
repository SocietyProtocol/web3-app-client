import { e2eOverride } from "@/lib/e2e-overrides";

const PUBLIC_RPC: Record<number, string> = {
  1: "https://ethereum-rpc.publicnode.com",
  11155111: "https://ethereum-sepolia-rpc.publicnode.com",
};

const ALCHEMY_NETWORK: Record<number, string> = {
  1: "eth-mainnet",
  11155111: "eth-sepolia",
};

/**
 * Same Alchemy endpoints wagmi and lib/auth use. Falls back to a public
 * node when the key is not set (local dev, tests).
 */
export function serverRpcUrl(chainId: number): string | undefined {
  // Hermetic browser tests only: a local fork. Ignored in production.
  const override = e2eOverride("E2E_RPC_URL");
  if (override) return override;
  const key = process.env.NEXT_PUBLIC_ALCHEMY_API_KEY;
  const network = ALCHEMY_NETWORK[chainId];
  if (key && network) return `https://${network}.g.alchemy.com/v2/${key}`;
  return PUBLIC_RPC[chainId];
}
