import { describe, expect, it } from "vitest";
import {
  Hex,
  concatHex,
  createPublicClient,
  decodeAbiParameters,
  encodeAbiParameters,
  hashTypedData,
  hexToBytes,
  http,
  keccak256,
  recoverAddress,
  size,
  sliceHex,
  toBytes,
  toHex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { mainnet, sepolia } from "viem/chains";
import {
  EIP6492_MAGIC,
  isEip6492Signature,
  lightAccountInnerSignature,
  lightAccountTypedData,
  normalizeOwnerSignature,
  wrapLightAccountSignature6492,
} from "./light-account-signature";
import {
  LIGHT_ACCOUNT_FACTORY,
  encodeCreateAccount,
  lightAccountAddress,
} from "./smart-account";

// Anvil/Hardhat dev key #1; test only.
const E = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const S = lightAccountAddress(E.address);
const D = keccak256(toBytes("society snapshot vote digest fixture"));

function expectedHash(chainId: bigint, account: Hex, digest: Hex): Hex {
  const domainSep = keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "uint256" },
        { type: "address" },
      ],
      [
        keccak256(
          toBytes(
            "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)",
          ),
        ),
        keccak256(toBytes("LightAccount")),
        keccak256(toBytes("2")),
        chainId,
        account,
      ],
    ),
  );
  const structHash = keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "bytes32" }],
      [
        keccak256(toBytes("LightAccountMessage(bytes message)")),
        keccak256(encodeAbiParameters([{ type: "bytes32" }], [digest])),
      ],
    ),
  );
  return keccak256(concatHex(["0x1901", domainSep, structHash]));
}

function withV(sig: Hex, v: number): Hex {
  const bytes = hexToBytes(sig);
  bytes[64] = v;
  return toHex(bytes);
}

describe("EIP6492_MAGIC", () => {
  it("is the 32-byte 0x6492 repeated suffix", () => {
    expect(EIP6492_MAGIC).toBe(
      "0x6492649264926492649264926492649264926492649264926492649264926492",
    );
    expect(size(EIP6492_MAGIC)).toBe(32);
  });
});

describe("lightAccountTypedData", () => {
  it("builds the LightAccount v2 domain and abi-encoded message", () => {
    const td = lightAccountTypedData(S.toLowerCase() as Hex, 1, D);
    expect(td.domain).toEqual({
      name: "LightAccount",
      version: "2",
      chainId: 1,
      verifyingContract: S,
    });
    expect(td.primaryType).toBe("LightAccountMessage");
    expect(td.types).toEqual({
      LightAccountMessage: [{ name: "message", type: "bytes" }],
    });
    // abi.encode(bytes32) is the digest itself, 32 bytes.
    expect(td.message.message).toBe(D);
    expect(Object.keys(td.types)).toEqual(["LightAccountMessage"]);
  });

  it("hashes to the hand-computed EIP-712 hash", () => {
    expect(hashTypedData(lightAccountTypedData(S, 1, D))).toBe(
      expectedHash(BigInt(1), S, D),
    );
    expect(hashTypedData(lightAccountTypedData(S, 11155111, D))).toBe(
      expectedHash(BigInt(11155111), S, D),
    );
  });

  it("binds the hash to chainId and account", () => {
    const h1 = hashTypedData(lightAccountTypedData(S, 1, D));
    const h2 = hashTypedData(lightAccountTypedData(S, 11155111, D));
    const h3 = hashTypedData(lightAccountTypedData(E.address, 1, D));
    expect(h1).not.toBe(h2);
    expect(h1).not.toBe(h3);
  });

  it("rejects digests that are not 32 bytes", () => {
    expect(() => lightAccountTypedData(S, 1, "0x1234")).toThrow(/32 bytes/);
    expect(() => lightAccountTypedData(S, 1, concatHex([D, "0x00"]))).toThrow(
      /32 bytes/,
    );
    expect(() => lightAccountTypedData(S, 1, "0xzz" as Hex)).toThrow();
  });

  it("rejects an invalid account address", () => {
    expect(() => lightAccountTypedData("0x1234", 1, D)).toThrow();
  });

  it("owner signature recovers to E only for the chain it was signed for", async () => {
    const td1 = lightAccountTypedData(S, 1, D);
    const sig = await E.signTypedData(td1);
    expect(
      await recoverAddress({ hash: hashTypedData(td1), signature: sig }),
    ).toBe(E.address);

    const hashSepolia = hashTypedData(lightAccountTypedData(S, 11155111, D));
    expect(hashSepolia).not.toBe(hashTypedData(td1));
    expect(
      await recoverAddress({ hash: hashSepolia, signature: sig }),
    ).not.toBe(E.address);
  });
});

describe("normalizeOwnerSignature", () => {
  it("keeps v 27/28 and maps v 0/1 to 27/28", async () => {
    const sig = await E.signTypedData(lightAccountTypedData(S, 1, D));
    const v = hexToBytes(sig)[64];
    expect([27, 28]).toContain(v);
    expect(normalizeOwnerSignature(sig)).toBe(sig);

    expect(normalizeOwnerSignature(withV(sig, 0))).toBe(withV(sig, 27));
    expect(normalizeOwnerSignature(withV(sig, 1))).toBe(withV(sig, 28));
    expect(normalizeOwnerSignature(withV(sig, 27))).toBe(withV(sig, 27));
    expect(normalizeOwnerSignature(withV(sig, 28))).toBe(withV(sig, 28));
  });

  it("returns lowercase hex for uppercase input", async () => {
    const sig = await E.signTypedData(lightAccountTypedData(S, 1, D));
    const upper = `0x${sig.slice(2).toUpperCase()}` as Hex;
    expect(normalizeOwnerSignature(upper)).toBe(sig.toLowerCase());
  });

  it("does not mutate a signature it rewrites", async () => {
    const sig = await E.signTypedData(lightAccountTypedData(S, 1, D));
    const v0 = withV(sig, 0);
    normalizeOwnerSignature(v0);
    expect(hexToBytes(v0)[64]).toBe(0);
  });

  it("rejects other v values and lengths", async () => {
    const sig = await E.signTypedData(lightAccountTypedData(S, 1, D));
    expect(() => normalizeOwnerSignature(withV(sig, 29))).toThrow(/v 29/);
    expect(() => normalizeOwnerSignature(withV(sig, 2))).toThrow(/v 2/);
    expect(() => normalizeOwnerSignature(sliceHex(sig, 0, 64))).toThrow(
      /65 bytes/,
    );
    expect(() => normalizeOwnerSignature(concatHex([sig, "0x00"]))).toThrow(
      /65 bytes/,
    );
    expect(() => normalizeOwnerSignature("0x")).toThrow(/65 bytes/);
    expect(() => normalizeOwnerSignature("0xnothex" as Hex)).toThrow(/hex/);
  });
});

describe("lightAccountInnerSignature", () => {
  it("prefixes the normalized owner signature with the EOA type byte", async () => {
    const sig = await E.signTypedData(lightAccountTypedData(S, 1, D));
    const inner = lightAccountInnerSignature(sig);
    expect(size(inner)).toBe(66);
    expect(inner.startsWith("0x00")).toBe(true);
    expect(sliceHex(inner, 1)).toBe(sig);
  });

  it("normalizes v before prefixing", async () => {
    const sig = await E.signTypedData(lightAccountTypedData(S, 1, D));
    const v = hexToBytes(sig)[64];
    const inner = lightAccountInnerSignature(withV(sig, v - 27));
    expect(sliceHex(inner, 1)).toBe(sig);
  });

  it("throws on a 64-byte signature", async () => {
    const sig = await E.signTypedData(lightAccountTypedData(S, 1, D));
    expect(() => lightAccountInnerSignature(sliceHex(sig, 0, 64))).toThrow();
  });
});

describe("wrapLightAccountSignature6492", () => {
  it("encodes (factory, createAccount calldata, inner) and appends the magic", async () => {
    const sig = await E.signTypedData(lightAccountTypedData(S, 1, D));
    const inner = lightAccountInnerSignature(sig);
    const wrapped = wrapLightAccountSignature6492(E.address, inner);

    expect(wrapped.endsWith(EIP6492_MAGIC.slice(2))).toBe(true);
    expect(isEip6492Signature(wrapped)).toBe(true);

    const body = sliceHex(wrapped, 0, size(wrapped) - 32);
    const [factory, factoryCalldata, decodedInner] = decodeAbiParameters(
      [{ type: "address" }, { type: "bytes" }, { type: "bytes" }],
      body,
    );
    expect(factory).toBe(LIGHT_ACCOUNT_FACTORY);
    expect(factoryCalldata).toBe(encodeCreateAccount(E.address, BigInt(0)));
    expect(decodedInner).toBe(inner);
  });

  it("uses the given salt", () => {
    const inner = concatHex(["0x00", `0x${"11".repeat(64)}1b`]);
    const wrapped = wrapLightAccountSignature6492(E.address, inner, BigInt(7));
    const [, factoryCalldata] = decodeAbiParameters(
      [{ type: "address" }, { type: "bytes" }, { type: "bytes" }],
      sliceHex(wrapped, 0, size(wrapped) - 32),
    );
    expect(factoryCalldata).toBe(encodeCreateAccount(E.address, BigInt(7)));
    expect(factoryCalldata).not.toBe(encodeCreateAccount(E.address));
  });
});

describe("isEip6492Signature", () => {
  it("detects the suffix case-insensitively", () => {
    expect(isEip6492Signature(EIP6492_MAGIC)).toBe(true);
    expect(
      isEip6492Signature(
        `0x${"ab".repeat(10)}${EIP6492_MAGIC.slice(2).toUpperCase()}` as Hex,
      ),
    ).toBe(true);
  });

  it("is false for plain signatures", async () => {
    const sig = await E.signTypedData(lightAccountTypedData(S, 1, D));
    expect(isEip6492Signature(sig)).toBe(false);
    expect(isEip6492Signature(lightAccountInnerSignature(sig))).toBe(false);
    expect(isEip6492Signature("0x")).toBe(false);
  });
});

// Opt-in: SNAPSHOT_LIVE_RPC=1 npx vitest run src/lib/light-account-signature.test.ts
// Uses read-only eth_call against public RPCs; S is undeployed for this key, so
// verification goes through the EIP-6492 path.
describe("live verifyHash", () => {
  const skipLive = !process.env.SNAPSHOT_LIVE_RPC;
  const clients = {
    1: createPublicClient({
      chain: mainnet,
      transport: http("https://ethereum-rpc.publicnode.com"),
    }),
    11155111: createPublicClient({
      chain: sepolia,
      transport: http("https://ethereum-sepolia-rpc.publicnode.com"),
    }),
  } as const;

  for (const [signed, other] of [
    [1, 11155111],
    [11155111, 1],
  ] as const) {
    it.skipIf(skipLive)(
      `a chain ${signed} signature verifies on ${signed} and not on ${other}`,
      async () => {
        const ownerSig = await E.signTypedData(
          lightAccountTypedData(S, signed, D),
        );
        const signature = wrapLightAccountSignature6492(
          E.address,
          lightAccountInnerSignature(ownerSig),
        );
        expect(
          await clients[signed].verifyHash({ address: S, hash: D, signature }),
        ).toBe(true);
        expect(
          await clients[other].verifyHash({ address: S, hash: D, signature }),
        ).toBe(false);
      },
      30_000,
    );
  }
});
