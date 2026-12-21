import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hexToBytes, size, type Hex } from "viem";
import {
  SHUTTER_EON_PUBKEY,
  SHUTTER_WASM_PATH,
  encryptShutterChoice,
  initShutter,
} from "./shutter";

// Loading the Go wasm takes a moment on a cold run.
const WASM_TIMEOUT = 60_000;

const PROPOSAL_ID: Hex =
  "0x5e1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8";
const SIGMA_A = new Uint8Array(32).fill(7);
const SIGMA_B = new Uint8Array(32).fill(9);

type Bridge = { encrypt?: unknown } & Record<string, unknown>;
const globalBridge = globalThis as { __wasm_bridge__?: Bridge };

// Copied from SHUTTER_EON_PUBKEY in sx.js
// (packages/sx.js/src/clients/offchain/utils.ts), the key snapshot.org
// encrypts shutter votes to. The sequencer accepts any 0x string as a shutter
// choice, so a wrong key would only show when the votes fail to decrypt at
// close. Change this only together with sx.js.
const SX_JS_SHUTTER_EON_PUBKEY =
  "0x0e6493bbb4ee8b19aa9b70367685049ff01dc9382c46aed83f8bc07d2a5ba3e6" +
  "030bd83b942c1fd3dff5b79bef3b40bf6b666e51e7f0be14ed62daaffad47435" +
  "265f5c9403b1a801921981f7d8659a9bd91fe92fb1cf9afdb16178a532adfaf5" +
  "1a237103874bb03afafe9cab2118dae1be5f08a0a28bf488c1581e9db4bc23ca";

describe("constants", () => {
  it("pins the eon public key to snapshot.org's and the same-origin wasm path", () => {
    expect(SHUTTER_EON_PUBKEY).toBe(SX_JS_SHUTTER_EON_PUBKEY);
    expect(hexToBytes(SHUTTER_EON_PUBKEY).length).toBe(128);
    expect(SHUTTER_WASM_PATH).toBe("/shutter/shutter-crypto-1.0.1.wasm");
  });

  it("public wasm is byte-identical to the installed package's wasm", () => {
    const sha = (p: string) =>
      createHash("sha256").update(readFileSync(p)).digest("hex");
    const req = createRequire(import.meta.url);
    const pkgDist = path.dirname(
      req.resolve("@shutter-network/shutter-crypto"),
    );
    const publicWasm = path.resolve(
      __dirname,
      "../../../public",
      SHUTTER_WASM_PATH.replace(/^\//, ""),
    );
    expect(sha(publicWasm)).toBe(
      sha(path.join(pkgDist, "shutter-crypto.wasm")),
    );
  });
});

describe("initShutter (real wasm, Node)", () => {
  it(
    "memoises the load: concurrent and later calls share one promise",
    async () => {
      const first = initShutter();
      const second = initShutter();
      expect(second).toBe(first);
      await first;
      expect(initShutter()).toBe(first);
      expect(typeof globalBridge.__wasm_bridge__?.encrypt).toBe("function");
    },
    WASM_TIMEOUT,
  );
});

describe("encryptShutterChoice (real wasm, Node)", () => {
  it(
    "returns lowercase 0x hex of a plausible ciphertext length",
    async () => {
      const out = await encryptShutterChoice(1, PROPOSAL_ID);
      expect(out).toMatch(/^0x[0-9a-f]+$/);
      expect(size(out)).toBeGreaterThanOrEqual(100);
      expect(size(out)).toBeLessThanOrEqual(400);
    },
    WASM_TIMEOUT,
  );

  it(
    "is deterministic for a fixed sigma and differs for another sigma",
    async () => {
      const a1 = await encryptShutterChoice(1, PROPOSAL_ID, { sigma: SIGMA_A });
      const a2 = await encryptShutterChoice(1, PROPOSAL_ID, { sigma: SIGMA_A });
      const b = await encryptShutterChoice(1, PROPOSAL_ID, { sigma: SIGMA_B });
      expect(a2).toBe(a1);
      expect(b).not.toBe(a1);
    },
    WASM_TIMEOUT,
  );

  it(
    "uses a fresh random sigma when none is given",
    async () => {
      const x = await encryptShutterChoice(2, PROPOSAL_ID);
      const y = await encryptShutterChoice(2, PROPOSAL_ID);
      expect(x).not.toBe(y);
    },
    WASM_TIMEOUT,
  );

  it(
    "binds the ciphertext to the choice and the proposal id",
    async () => {
      const base = await encryptShutterChoice(1, PROPOSAL_ID, {
        sigma: SIGMA_A,
      });
      const otherChoice = await encryptShutterChoice(2, PROPOSAL_ID, {
        sigma: SIGMA_A,
      });
      const otherId = await encryptShutterChoice(
        1,
        `0x${"11".repeat(32)}` as Hex,
        { sigma: SIGMA_A },
      );
      expect(otherChoice).not.toBe(base);
      expect(otherId).not.toBe(base);
    },
    WASM_TIMEOUT,
  );

  it("rejects a proposal id that is not 32 bytes", async () => {
    await expect(
      encryptShutterChoice(1, `0x${"ab".repeat(31)}` as Hex),
    ).rejects.toThrow(/32 bytes/);
    await expect(
      encryptShutterChoice(1, `0x${"ab".repeat(33)}` as Hex),
    ).rejects.toThrow(/32 bytes/);
  });

  it("rejects a sigma that is not 32 bytes", async () => {
    await expect(
      encryptShutterChoice(1, PROPOSAL_ID, { sigma: new Uint8Array(31) }),
    ).rejects.toThrow(/sigma/);
  });
});

// These load a fresh copy of ./shutter against a fake package so the module
// promise starts empty and the bridge can be controlled.
describe("initShutter (fake package)", () => {
  let savedBridge: Bridge | undefined;

  afterEach(() => {
    vi.doUnmock("@shutter-network/shutter-crypto");
    vi.resetModules();
    globalBridge.__wasm_bridge__ = savedBridge;
  });

  async function loadWithFake(init: (url?: string) => Promise<void>) {
    savedBridge = globalBridge.__wasm_bridge__;
    globalBridge.__wasm_bridge__ = {};
    vi.resetModules();
    const fake = {
      init: vi.fn(init),
      encrypt: vi.fn(async () => new Uint8Array([0xab, 0xcd])),
    };
    vi.doMock("@shutter-network/shutter-crypto", () => ({
      default: fake,
      ...fake,
    }));
    const mod = await import("./shutter");
    return { mod, fake };
  }

  it("calls init once with the given url and passes encrypt inputs through", async () => {
    const { mod, fake } = await loadWithFake(async () => {
      globalBridge.__wasm_bridge__ = { encrypt: () => undefined };
    });
    await Promise.all([
      mod.initShutter(SHUTTER_WASM_PATH),
      mod.initShutter(SHUTTER_WASM_PATH),
    ]);
    const out = await mod.encryptShutterChoice(3, PROPOSAL_ID, {
      wasmUrl: SHUTTER_WASM_PATH,
      sigma: SIGMA_A,
    });
    expect(fake.init).toHaveBeenCalledTimes(1);
    expect(fake.init).toHaveBeenCalledWith(SHUTTER_WASM_PATH);
    expect(out).toBe("0xabcd");
    expect(fake.encrypt).toHaveBeenCalledWith(
      new TextEncoder().encode("3"),
      hexToBytes(SHUTTER_EON_PUBKEY),
      hexToBytes(PROPOSAL_ID),
      SIGMA_A,
    );
  });

  it("waits for the bridge to appear after init resolves", async () => {
    const { mod } = await loadWithFake(async () => {
      setTimeout(() => {
        globalBridge.__wasm_bridge__ = { encrypt: () => undefined };
      }, 50);
    });
    let done = false;
    const p = mod.initShutter().then(() => {
      done = true;
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(done).toBe(false);
    await p;
    expect(done).toBe(true);
  });

  it("forgets a failed init so the next call retries", async () => {
    let calls = 0;
    const { mod, fake } = await loadWithFake(async () => {
      calls += 1;
      if (calls === 1) throw new Error("wasm fetch failed");
      globalBridge.__wasm_bridge__ = { encrypt: () => undefined };
    });
    const failed = mod.initShutter();
    await expect(failed).rejects.toThrow("wasm fetch failed");
    const retried = mod.initShutter();
    expect(retried).not.toBe(failed);
    await expect(retried).resolves.toBeUndefined();
    expect(fake.init).toHaveBeenCalledTimes(2);
  });

  // Runs on real timers: the dynamic import inside initShutter resolves on a
  // macrotask, so fake timers would advance before the poll loop starts.
  it(
    "times out after 5 s when the bridge never appears, then retries",
    async () => {
      const { mod, fake } = await loadWithFake(async () => undefined);
      const started = Date.now();
      const p = mod.initShutter();
      await expect(p).rejects.toThrow(/did not start/);
      expect(Date.now() - started).toBeGreaterThanOrEqual(4_900);
      globalBridge.__wasm_bridge__ = { encrypt: () => undefined };
      const retried = mod.initShutter();
      expect(retried).not.toBe(p);
      await expect(retried).resolves.toBeUndefined();
      expect(fake.init).toHaveBeenCalledTimes(2);
    },
    15_000,
  );
});
