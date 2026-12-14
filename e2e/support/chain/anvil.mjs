// Local chain for the hermetic layer:
//   anvil (fork of Sepolia, chain id 11155111)
// Runs as its own OS process on a fixed local port.
import path from "node:path";
import { createRequire } from "node:module";
import {
  CHAIN_ID,
  CONTRACTS,
  FORK_BLOCK,
  FORK_RPC_URL,
  HOST,
  PORTS,
  REPO_DIR,
  TEST_MNEMONIC,
  URLS,
  baseEnv,
} from "../stack/config.mjs";
import { jsonRpc, waitFor } from "../stack/processes.mjs";

const rootRequire = createRequire(path.join(REPO_DIR, "package.json"));

/** The anvil binary shipped by the @foundry-rs/anvil npm package for this platform. */
export function anvilBinary() {
  if (process.env.E2E_ANVIL_BIN) return process.env.E2E_ANVIL_BIN;
  const arch = { arm64: "arm64", x64: "amd64" }[process.arch];
  const platformName = { darwin: "darwin", linux: "linux", win32: "win32" }[process.platform];
  try {
    const packageJson = rootRequire.resolve(`@foundry-rs/anvil-${platformName}-${arch}/package.json`);
    return path.join(path.dirname(packageJson), "bin", process.platform === "win32" ? "anvil.exe" : "anvil");
  } catch {
    throw new Error(
      `No anvil binary for ${process.platform}/${process.arch} in node_modules.\n` +
        "Run `yarn install --frozen-lockfile` in the repository root, or set E2E_ANVIL_BIN.",
    );
  }
}

/**
 * Starts anvil in `group`.
 * Returns the timings and the fork that anvil serves.
 */
export async function startChainStack(group) {
  const timings = {};

  const anvil = group.launch(
    "anvil",
    anvilBinary(),
    [
      "--fork-url", FORK_RPC_URL,
      "--fork-block-number", String(FORK_BLOCK),
      "--retries", "8",
      "--timeout", "30000",
      "--chain-id", String(CHAIN_ID),
      "--host", HOST,
      "--port", String(PORTS.anvil),
      "--mnemonic", TEST_MNEMONIC,
      "--accounts", "4",
      "--balance", "10000",
    ],
    { env: baseEnv() },
  );
  timings.anvilMs = (
    await waitFor("anvil", async () => Number(await jsonRpc(URLS.anvil, "eth_chainId", [], 2_000)) === CHAIN_ID, {
      timeoutMs: 90_000,
      entry: anvil,
    })
  ).ms;

  // A fork starts at the fork block's timestamp. Move the chain clock to now,
  // so that signatures with a wall-clock deadline and on-screen times behave
  // as they do on a live chain.
  await jsonRpc(URLS.anvil, "evm_setTime", [Math.floor(Date.now() / 1000)]);
  await jsonRpc(URLS.anvil, "evm_mine", []);

  const code = await jsonRpc(URLS.anvil, "eth_getCode", [CONTRACTS.badges, "latest"], 60_000);
  if (!code || code === "0x") {
    throw new Error(`The fork has no code for the badges contract at ${CONTRACTS.badges}. Check the fork RPC and block.`);
  }

  return { timings, forkBlock: FORK_BLOCK, forkRpcUrl: FORK_RPC_URL };
}
