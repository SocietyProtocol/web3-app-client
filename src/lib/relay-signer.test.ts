import { generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type Hex,
  bytesToHex,
  getAddress,
  hashMessage,
  hashTypedData,
  hexToBytes,
  keccak256,
  parseSignature,
  recoverAddress,
  recoverTransactionAddress,
  serializeTransaction,
  type TransactionSerializableEIP1559,
  type TransactionSerializableLegacy,
  type TransactionSerializedLegacy,
  verifyMessage,
  verifyTypedData,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

vi.mock("server-only", () => ({}));

import {
  type KmsSignerClient,
  SECP256K1_HALF_N,
  SECP256K1_N,
  createKmsAccount,
  getRelaySigner,
  isRelaySignerConfigured,
  normalizeLowS,
  parseDerSignature,
  publicKeyDerToAddress,
  recoverSignatureParity,
  resetRelaySignerCache,
} from "@/lib/relay-signer";

function encodeDerInteger(value: bigint): Uint8Array {
  let hex = value.toString(16);
  if (hex.length % 2 !== 0) hex = `0${hex}`;
  const raw = hexToBytes(`0x${hex}`);
  // Prepend 0x00 if MSB is set so ASN.1 treats it as positive
  const body = (raw[0] & 0x80) !== 0 ? new Uint8Array([0x00, ...raw]) : raw;
  return new Uint8Array([0x02, body.length, ...body]);
}

function encodeDerSignature(r: bigint, s: bigint): Uint8Array {
  const rBytes = encodeDerInteger(r);
  const sBytes = encodeDerInteger(s);
  return new Uint8Array([
    0x30,
    rBytes.length + sBytes.length,
    ...rBytes,
    ...sBytes,
  ]);
}

function makeSecp256k1KeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", {
    namedCurve: "secp256k1",
  });
  const spkiDer = new Uint8Array(
    publicKey.export({ type: "spki", format: "der" }),
  );
  // Extract raw 32-byte private key from JWK so we can cross-check against viem
  const jwk = privateKey.export({ format: "jwk" });
  const rawPriv = Buffer.from(jwk.d!, "base64url");
  const privHex = bytesToHex(new Uint8Array(rawPriv)) as Hex;
  const viemAccount = privateKeyToAccount(privHex);
  return { spkiDer, privHex, viemAccount, expectedAddress: viemAccount.address };
}

function makeMockKmsClient(
  spkiDer: Uint8Array,
  viemAccount: ReturnType<typeof privateKeyToAccount>,
  options?: { forceHighS?: boolean },
): KmsSignerClient {
  return {
    send: vi.fn(async (command: unknown) => {
      const cmd = command as { constructor: { name: string }; input?: { Message?: Uint8Array } };
      if (cmd.constructor.name === "GetPublicKeyCommand") {
        return { PublicKey: spkiDer };
      }
      if (cmd.constructor.name === "SignCommand") {
        const digestHex = bytesToHex(cmd.input!.Message!) as Hex;
        // Sign raw 32-byte digest (matching KMS MessageType: "DIGEST", SigningAlgorithm: "ECDSA_SHA_256")
        const rawSig = await viemAccount.sign({ hash: digestHex });
        const { r, s } = parseSignature(rawSig);
        const rBig = BigInt(r);
        let sBig = BigInt(s);
        if (options?.forceHighS && sBig <= SECP256K1_HALF_N) {
          sBig = SECP256K1_N - sBig;
        }
        return { Signature: encodeDerSignature(rBig, sBig) };
      }
      throw new Error(`Unexpected KMS command: ${cmd.constructor.name}`);
    }) as KmsSignerClient["send"],
  };
}

afterEach(() => {
  resetRelaySignerCache();
  vi.unstubAllEnvs();
});

describe("publicKeyDerToAddress", () => {
  it("derives the exact Ethereum address from secp256k1 SPKI DER bytes", () => {
    const { spkiDer, expectedAddress } = makeSecp256k1KeyPair();
    expect(publicKeyDerToAddress(spkiDer)).toBe(expectedAddress);
  });

  it("rejects a non-secp256k1 (P-256) SPKI public key", () => {
    const { publicKey } = generateKeyPairSync("ec", {
      namedCurve: "prime256v1",
    });
    const spkiDer = new Uint8Array(
      publicKey.export({ type: "spki", format: "der" }),
    );
    expect(() => publicKeyDerToAddress(spkiDer)).toThrow(/secp256k1/i);
  });

  it("rejects trailing bytes after the SPKI sequence", () => {
    const { spkiDer } = makeSecp256k1KeyPair();
    const corrupted = new Uint8Array([...spkiDer, 0x00]);
    expect(() => publicKeyDerToAddress(corrupted)).toThrow(/Trailing bytes/i);
  });
});

describe("parseDerSignature & normalizeLowS", () => {
  it("parses DER signatures with leading zero padding (MSB >= 0x80)", () => {
    const r = BigInt(
      "0x8fffffffffffffffffffffffffffffff00000000000000000000000000000001",
    );
    const s = BigInt(
      "0x9abcdef0123456789abcdef0123456789abcdef0123456789abcdef012345678",
    );
    const der = encodeDerSignature(r, s);
    expect(parseDerSignature(der)).toEqual({ r, s });
  });

  it("parses DER signatures with short (<32 byte) integers", () => {
    const r = BigInt("0x010203");
    const s = BigInt("0x04050607");
    const der = encodeDerSignature(r, s);
    expect(parseDerSignature(der)).toEqual({ r, s });
  });

  it("rejects negative DER integers and non-canonical leading zero padding", () => {
    // High bit set without 0x00 prefix -> negative
    const negative = new Uint8Array([0x30, 0x06, 0x02, 0x01, 0x80, 0x02, 0x01, 0x01]);
    expect(() => parseDerSignature(negative)).toThrow(/positive/i);

    // Leading 0x00 when next byte has MSB 0 -> non-canonical
    const nonCanonical = new Uint8Array([
      0x30, 0x07, 0x02, 0x02, 0x00, 0x7f, 0x02, 0x01, 0x01,
    ]);
    expect(() => parseDerSignature(nonCanonical)).toThrow(/Non-canonical/i);
  });

  it("rejects out-of-range r/s values (>= secp256k1N) and trailing bytes", () => {
    const outOfRange = encodeDerSignature(SECP256K1_N, BigInt(1));
    expect(() => parseDerSignature(outOfRange)).toThrow(/out of secp256k1 range/i);

    const valid = encodeDerSignature(BigInt(1), BigInt(2));
    expect(() => parseDerSignature(new Uint8Array([...valid, 0x01]))).toThrow(
      /Trailing bytes/i,
    );
  });

  it("normalizes high-s to canonical low-s and preserves low-s", () => {
    expect(normalizeLowS(SECP256K1_HALF_N)).toBe(SECP256K1_HALF_N);
    const highS = SECP256K1_HALF_N + BigInt(1);
    const flipped = normalizeLowS(highS);
    expect(flipped).toBe(SECP256K1_N - highS);
    expect(flipped <= SECP256K1_HALF_N).toBe(true);
  });
});

describe("createKmsAccount real secp256k1 round-trip", () => {
  it("signs digests, messages, typed data, and EIP-1559 & legacy transactions with low-s and exact yParity", async () => {
    const { spkiDer, viemAccount, expectedAddress } = makeSecp256k1KeyPair();
    const kmsClient = makeMockKmsClient(spkiDer, viemAccount, {
      forceHighS: true,
    });
    const account = await createKmsAccount({
      keyId: "arn:aws:kms:us-east-1:123456789012:key/test",
      kmsClient,
    });

    expect(account.address).toBe(expectedAddress);

    // Sign enough distinct hashes to reliably exercise both yParity=0 and yParity=1
    const paritiesSeen = new Set<number>();
    for (let i = 0; i < 16; i += 1) {
      const hash = keccak256(`0x${i.toString(16).padStart(2, "0")}`);
      const sig = await account.sign!({ hash });
      const recovered = await recoverAddress({ hash, signature: sig });
      expect(recovered).toBe(expectedAddress);
      // Verify s is strictly low-s (canonical EIP-2)
      const s = BigInt(`0x${sig.slice(66, 130)}`);
      expect(s <= SECP256K1_HALF_N).toBe(true);
      const vByte = Number(`0x${sig.slice(130, 132)}`);
      paritiesSeen.add(vByte % 2);
    }
    expect(paritiesSeen.size).toBe(2);

    // Personal message round-trip
    const msgSig = await account.signMessage({ message: "hello society" });
    expect(
      await verifyMessage({
        address: expectedAddress,
        message: "hello society",
        signature: msgSig,
      }),
    ).toBe(true);
    expect(
      await recoverAddress({ hash: hashMessage("hello society"), signature: msgSig }),
    ).toBe(expectedAddress);

    // Typed data round-trip
    const typedData = {
      domain: {
        name: "SocietyProtocol",
        version: "1",
        chainId: 11155111,
        verifyingContract: getAddress(
          "0x12406bB6d11Cb641e100F1d8595c0C5e63F0bD47",
        ),
      },
      types: {
        CreateProfile: [
          { name: "user", type: "address" },
          { name: "metadataURI", type: "string" },
          { name: "nonce", type: "uint256" },
          { name: "deadline", type: "uint256" },
        ],
      },
      primaryType: "CreateProfile" as const,
      message: {
        user: expectedAddress,
        metadataURI: "ipfs://bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy",
        nonce: BigInt(0),
        deadline: BigInt(1_900_000_000),
      },
    };
    const typedSig = await account.signTypedData(typedData);
    expect(
      await verifyTypedData({
        address: expectedAddress,
        ...typedData,
        signature: typedSig,
      }),
    ).toBe(true);
    expect(
      await recoverAddress({
        hash: hashTypedData(typedData),
        signature: typedSig,
      }),
    ).toBe(expectedAddress);

    // EIP-1559 transaction round-trip
    const eip1559Tx: TransactionSerializableEIP1559 = {
      type: "eip1559",
      chainId: 11155111,
      nonce: 7,
      to: getAddress("0x12406bB6d11Cb641e100F1d8595c0C5e63F0bD47"),
      data: "0x1234",
      gas: BigInt(250_000),
      maxFeePerGas: BigInt(2_000_000_000),
      maxPriorityFeePerGas: BigInt(100_000_000),
      value: BigInt(0),
    };
    const signedEip1559 = await account.signTransaction(eip1559Tx, {
      serializer: serializeTransaction,
    });
    expect(
      await recoverTransactionAddress({
        serializedTransaction: signedEip1559 as `0x02${string}`,
      }),
    ).toBe(expectedAddress);

    // Legacy EIP-155 transaction round-trip
    const legacyTx: TransactionSerializableLegacy = {
      type: "legacy",
      chainId: 11155111,
      nonce: 8,
      to: getAddress("0x12406bB6d11Cb641e100F1d8595c0C5e63F0bD47"),
      data: "0x1234",
      gas: BigInt(250_000),
      gasPrice: BigInt(2_000_000_000),
      value: BigInt(0),
    };
    const signedLegacy = await account.signTransaction(legacyTx, {
      serializer: serializeTransaction,
    });
    expect(
      await recoverTransactionAddress({
        serializedTransaction: signedLegacy as TransactionSerializedLegacy,
      }),
    ).toBe(expectedAddress);
  });

  it("throws when parity recovery fails against a mismatched address", async () => {
    const { viemAccount } = makeSecp256k1KeyPair();
    const wrongAddress = privateKeyToAccount(generatePrivateKey()).address;
    const hash = keccak256("0xdeadbeef");
    const rawSig = await viemAccount.sign({ hash });
    const { r, s } = parseSignature(rawSig);
    await expect(
      recoverSignatureParity({
        hash,
        r: BigInt(r),
        s: BigInt(s),
        expectedAddress: wrongAddress,
      }),
    ).rejects.toThrow(/parity recovery/i);
  });
});

describe("E2E_RELAYER_PRIVATE_KEY gating", () => {
  it("refuses E2E_RELAYER_PRIVATE_KEY outside hermetic E2E builds", async () => {
    const key = generatePrivateKey();
    vi.stubEnv("E2E_RELAYER_PRIVATE_KEY", key);
    vi.stubEnv("RELAY_KMS_KEY_ID", "");

    // Missing E2E_HERMETIC / NEXT_PUBLIC_E2E_BUILD (like staging or prod)
    vi.stubEnv("NEXT_PUBLIC_ENVIRONMENT", "development");
    vi.stubEnv("NEXT_PUBLIC_E2E_BUILD", "");
    vi.stubEnv("E2E_HERMETIC", "1");
    expect(isRelaySignerConfigured()).toBe(false);
    await expect(getRelaySigner()).rejects.toThrow(/RELAY_KMS_KEY_ID/);

    // Production with everything set -> still refused!
    vi.stubEnv("NEXT_PUBLIC_ENVIRONMENT", "production");
    vi.stubEnv("NEXT_PUBLIC_E2E_BUILD", "1");
    vi.stubEnv("E2E_HERMETIC", "1");
    expect(isRelaySignerConfigured()).toBe(false);
    await expect(getRelaySigner()).rejects.toThrow(/RELAY_KMS_KEY_ID/);
  });

  it("accepts E2E_RELAYER_PRIVATE_KEY ONLY when all three E2E locks hold", async () => {
    const key = generatePrivateKey();
    const expected = privateKeyToAccount(key).address;
    vi.stubEnv("E2E_RELAYER_PRIVATE_KEY", key);
    vi.stubEnv("RELAY_KMS_KEY_ID", "");
    vi.stubEnv("NEXT_PUBLIC_ENVIRONMENT", "development");
    vi.stubEnv("NEXT_PUBLIC_E2E_BUILD", "1");
    vi.stubEnv("E2E_HERMETIC", "1");

    expect(isRelaySignerConfigured()).toBe(true);
    const account = await getRelaySigner();
    expect(account.address).toBe(expected);
  });
});
