/**
 * External URLs and endpoints used throughout the application
 */

export const URLS = {
  // Block explorers
  ETHERSCAN_MAINNET: "https://etherscan.io",
  ETHERSCAN_SEPOLIA: "https://sepolia.etherscan.io",

  // IPFS gateways
  // Where pinned content lives: stored in on-chain and subgraph URIs. Keep it.
  IPFS_GATEWAY: `https://ipfs.filebase.io/ipfs`,
  // Where the browser loads IPFS images from: the app's own /ipfs/<cid> route
  // (src/app/ipfs/[cid]/route.ts), which blockers do not block.
  IPFS_IMAGE_PATH: "/ipfs",

  // Social
  TWITTER: "https://x.com/ProtocolSociety",
  DISCORD: "https://discord.com/invite/fpk7eH7aWQ",
} as const;
