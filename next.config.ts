import type { NextConfig } from "next";

// RainbowKit pulls Coinbase CDP, which statically imports optional x402/Solana
// peers the Outpost does not use and does not install.
const optionalWalletModules = [
  "@x402/core",
  "@x402/core/client",
  "@x402/evm",
  "@x402/evm/exact/client",
  "@x402/evm/upto/client",
  "@x402/svm",
  "@x402/svm/exact/client",
  "@solana/kit",
] as const;

// No limits on scripts and connections: wallets and analytics bring their own.
const securityHeaders = {
  "Content-Security-Policy": [
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    // Safe opens the app in a frame (safeWallet in src/lib/wallets.ts).
    "frame-ancestors 'self' https://app.safe.global",
  ].join("; "),
  "Permissions-Policy": "camera=(), geolocation=(), microphone=()",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=31536000",
  "X-Content-Type-Options": "nosniff",
};

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Every picture being resized is held in memory whole, so none may be larger
  // than what people can upload (MAX_UPLOAD_IMAGE_BYTES).
  images: { maximumResponseBody: 2 * 1024 * 1024 },
  // src/proxy.ts refuses every request with a body. The default keeps 10 MB of
  // each one in memory. The routes it does not run for have their own limits.
  experimental: {
    proxyClientMaxBodySize: "1kb",
    // Some pictures are decoded as a whole, 4 bytes a pixel: 64 MB at most. Larger ones are passed on as they are.
    imgOptMaxInputPixels: 16_000_000,
    // Every release is built from nothing, so writing a cache would only cost time.
    turbopackFileSystemCacheForBuild: false,
  },
  headers: async () => [
    {
      // Pictures from IPFS set their own, stricter ones.
      source: "/((?!ipfs/).*)",
      headers: Object.entries(securityHeaders).map(([key, value]) => ({ key, value })),
    },
  ],
  // Enabled inside Docker builds (`NEXT_OUTPUT_STANDALONE=1`) so the runtime
  // image ships a minimal standalone server (~250 MB instead of ~6.45 GB)
  // without affecting local `next start` or the hermetic E2E launcher.
  output: process.env.NEXT_OUTPUT_STANDALONE === "1" ? "standalone" : undefined,
  env: {
    // The mark of the hermetic test suite's own build (src/lib/e2e-build.ts).
    // Next inlines a NEXT_PUBLIC_ variable only when it is set at build time;
    // an unset one stays a live process.env read in the server bundle, which
    // the server's runtime environment could then switch on. Listing it here
    // inlines it into every bundle, server included, whatever the build had:
    // "1" for the suite's build, "" for every other build.
    NEXT_PUBLIC_E2E_BUILD: process.env.NEXT_PUBLIC_E2E_BUILD === "1" ? "1" : "",
  },
  serverExternalPackages: [
    "pino",
    "thread-stream",
    "@walletconnect/ethereum-provider",
    "@aws-sdk/client-s3",
    "node-libcurl",
    "@whatwg-node/fetch",
  ],
  // Set by the builds that run beside `pnpm type-check` (Dockerfile, e2e/support/stack/app.mjs), not after it.
  typescript: { ignoreBuildErrors: process.env.TYPES_CHECKED_APART === "1" },
  turbopack: {
    // CommonJS, because Turbopack refuses a name that an ES module does not export.
    resolveAlias: Object.fromEntries(optionalWalletModules.map((name) => [name, "./src/lib/empty-module.cjs"])),
  },
};

export default nextConfig;
