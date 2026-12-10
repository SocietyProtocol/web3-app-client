import { bytesToHex, hexToBytes, toBytes, type Hex } from "viem";

/**
 * Shutter eon public key that snapshot.org uses for "shutter" privacy
 * proposals (hardcoded the same way in sx.js). Choices are encrypted to it
 * with the proposal id as the identity, and Shutter releases the decryption
 * key when the proposal closes.
 */
export const SHUTTER_EON_PUBKEY: Hex =
  "0x0e6493bbb4ee8b19aa9b70367685049ff01dc9382c46aed83f8bc07d2a5ba3e6030bd83b942c1fd3dff5b79bef3b40bf6b666e51e7f0be14ed62daaffad47435265f5c9403b1a801921981f7d8659a9bd91fe92fb1cf9afdb16178a532adfaf51a237103874bb03afafe9cab2118dae1be5f08a0a28bf488c1581e9db4bc23ca";

/**
 * Same-origin copy of node_modules/@shutter-network/shutter-crypto/dist/
 * shutter-crypto.wasm (public/shutter/). The version is in the file name so a
 * package bump needs a new copy; shutter.test.ts checks the two match.
 */
export const SHUTTER_WASM_PATH = "/shutter/shutter-crypto-1.0.1.wasm";

const BRIDGE_POLL_MS = 10;
const BRIDGE_TIMEOUT_MS = 5_000;

type ShutterCrypto = typeof import("@shutter-network/shutter-crypto");

let initPromise: Promise<void> | null = null;

// The package is a webpack UMD bundle. Depending on the bundler or loader the
// functions are on the namespace itself or on its `default` (CommonJS
// module.exports).
async function loadShutterCrypto(): Promise<ShutterCrypto> {
  const mod = (await import("@shutter-network/shutter-crypto")) as
    | ShutterCrypto
    | (ShutterCrypto & { default?: ShutterCrypto });
  const candidate =
    "default" in mod && mod.default && typeof mod.default.init === "function"
      ? mod.default
      : mod;
  if (typeof candidate.init !== "function") {
    throw new Error("shutter-crypto did not load");
  }
  return candidate;
}

function bridgeReady(): boolean {
  const bridge = (globalThis as { __wasm_bridge__?: { encrypt?: unknown } })
    .__wasm_bridge__;
  return typeof bridge?.encrypt === "function";
}

// In the browser, init() with instantiateStreaming starts the Go program but
// returns before it has registered __wasm_bridge__.encrypt, and encrypt()
// throws until then. Wait for it here.
function waitForBridge(): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const check = () => {
      if (bridgeReady()) {
        resolve();
        return;
      }
      if (Date.now() - started >= BRIDGE_TIMEOUT_MS) {
        reject(new Error("Shutter encryption did not start in time."));
        return;
      }
      setTimeout(check, BRIDGE_POLL_MS);
    };
    check();
  });
}

/**
 * Loads the shutter-crypto wasm once per page. In the browser pass
 * SHUTTER_WASM_PATH; in Node pass undefined so the package reads the wasm next
 * to its own bundle. A failed load is not cached, so the next call retries.
 */
export function initShutter(wasmUrl?: string): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      const shutter = await loadShutterCrypto();
      await shutter.init(wasmUrl);
      await waitForBridge();
    })();
    initPromise.catch(() => {
      initPromise = null;
    });
  }
  return initPromise;
}

/**
 * Encrypts a single-choice vote the way snapshot.org does for shutter
 * proposals: JSON.stringify(choice) encrypted to SHUTTER_EON_PUBKEY with the
 * proposal id as the identity. Returns lowercase 0x hex, which goes into the
 * Vote message as a string choice.
 */
export async function encryptShutterChoice(
  choice: number,
  proposalId: Hex,
  opts?: { wasmUrl?: string; sigma?: Uint8Array },
): Promise<Hex> {
  const identity = hexToBytes(proposalId);
  if (identity.length !== 32) {
    throw new Error("Shutter proposal id must be 32 bytes.");
  }
  const sigma = opts?.sigma ?? crypto.getRandomValues(new Uint8Array(32));
  if (sigma.length !== 32) {
    throw new Error("Shutter sigma must be 32 bytes.");
  }
  const plaintext = toBytes(JSON.stringify(choice));

  await initShutter(opts?.wasmUrl);
  const shutter = await loadShutterCrypto();
  const out = await shutter.encrypt(
    plaintext,
    hexToBytes(SHUTTER_EON_PUBKEY),
    identity,
    sigma,
  );
  return bytesToHex(out);
}
