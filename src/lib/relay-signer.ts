import "server-only";

import {
  GetPublicKeyCommand,
  KMSClient,
  SignCommand,
  type KMSClientConfig,
} from "@aws-sdk/client-kms";
import {
  type Address,
  type Hex,
  type LocalAccount,
  bytesToHex,
  getAddress,
  getTransactionType,
  hashMessage,
  hashTypedData,
  hexToBytes,
  isAddressEqual,
  isHex,
  keccak256,
  recoverAddress,
  serializeSignature,
  serializeTransaction,
  toHex,
} from "viem";
import { privateKeyToAccount, toAccount } from "viem/accounts";
import { e2eOverride } from "@/lib/e2e-overrides";

export const SECP256K1_N = BigInt(
  "0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141",
);
export const SECP256K1_HALF_N = SECP256K1_N / BigInt(2);

// ASN.1 DER OID bytes for id-ecPublicKey (1.2.840.10045.2.1): 2a 86 48 ce 3d 02 01
const EC_PUBLIC_KEY_OID_BYTES = new Uint8Array([
  0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01,
]);
// ASN.1 DER OID bytes for secp256k1 (1.3.132.0.10): 2b 81 04 00 0a
const SECP256K1_OID_BYTES = new Uint8Array([0x2b, 0x81, 0x04, 0x00, 0x0a]);
const KMS_CALL_TIMEOUT_MS = 10_000;

export type KmsSignerClient = {
  send(
    command: GetPublicKeyCommand,
    options?: { abortSignal?: AbortSignal },
  ): Promise<{ PublicKey?: Uint8Array }>;
  send(
    command: SignCommand,
    options?: { abortSignal?: AbortSignal },
  ): Promise<{ Signature?: Uint8Array }>;
};

function readDerElement(
  bytes: Uint8Array,
  offset: number,
  expectedTag: number,
): { value: Uint8Array; nextOffset: number } {
  if (offset >= bytes.length) {
    throw new Error("Unexpected end of DER input");
  }
  const tag = bytes[offset];
  if (tag !== expectedTag) {
    throw new Error(
      `Unexpected DER tag: expected 0x${expectedTag.toString(16)}, got 0x${tag.toString(16)}`,
    );
  }
  if (offset + 1 >= bytes.length) {
    throw new Error("Truncated DER length");
  }
  const firstLen = bytes[offset + 1];
  let length = 0;
  let valueStart = offset + 2;

  if (firstLen < 0x80) {
    length = firstLen;
  } else {
    const numOctets = firstLen & 0x7f;
    if (numOctets === 0 || numOctets > 4) {
      throw new Error("Unsupported DER length encoding");
    }
    if (offset + 2 + numOctets > bytes.length) {
      throw new Error("Truncated DER long-form length");
    }
    // Reject non-canonical leading zero in length octets
    if (bytes[offset + 2] === 0) {
      throw new Error("Non-canonical DER length encoding");
    }
    for (let i = 0; i < numOctets; i += 1) {
      length = (length << 8) | bytes[offset + 2 + i];
    }
    if (length < 0x80) {
      throw new Error("Non-canonical DER long-form length");
    }
    valueStart = offset + 2 + numOctets;
  }

  const nextOffset = valueStart + length;
  if (nextOffset > bytes.length) {
    throw new Error("DER element extends past end of buffer");
  }

  return {
    value: bytes.subarray(valueStart, nextOffset),
    nextOffset,
  };
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function parseDerPositiveInteger(bytes: Uint8Array): bigint {
  if (bytes.length === 0) {
    throw new Error("Empty DER integer");
  }
  // High bit set without leading 0x00 indicates a negative DER integer
  if ((bytes[0] & 0x80) !== 0) {
    throw new Error("DER integer must be positive");
  }
  let normalized = bytes;
  if (bytes[0] === 0x00) {
    if (bytes.length === 1 || (bytes[1] & 0x80) === 0) {
      throw new Error("Non-canonical DER integer padding");
    }
    normalized = bytes.subarray(1);
  }
  if (normalized.length === 0 || normalized.length > 32) {
    throw new Error(
      `DER secp256k1 integer length out of range: ${normalized.length}`,
    );
  }
  return BigInt(bytesToHex(normalized));
}

/**
 * Derives the checksummed Ethereum address from an ASN.1 DER SubjectPublicKeyInfo
 * (SPKI) secp256k1 public key as returned by AWS KMS GetPublicKey.
 */
export function publicKeyDerToAddress(spkiDer: Uint8Array): Address {
  const outer = readDerElement(spkiDer, 0, 0x30);
  if (outer.nextOffset !== spkiDer.length) {
    throw new Error("Trailing bytes in SPKI DER public key");
  }

  const algId = readDerElement(outer.value, 0, 0x30);
  // Verify id-ecPublicKey (1.2.840.10045.2.1) and secp256k1 (1.3.132.0.10) with no trailing elements
  const keyOid = readDerElement(algId.value, 0, 0x06);
  if (!bytesEqual(keyOid.value, EC_PUBLIC_KEY_OID_BYTES)) {
    throw new Error("KMS public key is not an EC public key (id-ecPublicKey)");
  }
  const curveOid = readDerElement(algId.value, keyOid.nextOffset, 0x06);
  if (!bytesEqual(curveOid.value, SECP256K1_OID_BYTES)) {
    throw new Error("KMS public key is not on secp256k1 (ECC_SECG_P256K1)");
  }
  if (curveOid.nextOffset !== algId.value.length) {
    throw new Error("Trailing elements in SPKI AlgorithmIdentifier");
  }

  const bitString = readDerElement(outer.value, algId.nextOffset, 0x03);
  if (bitString.nextOffset !== outer.value.length) {
    throw new Error("Trailing elements in SPKI DER public key");
  }
  if (
    bitString.value.length !== 66 ||
    bitString.value[0] !== 0x00 ||
    bitString.value[1] !== 0x04
  ) {
    throw new Error(
      "Expected 65-byte uncompressed secp256k1 point (0x04 || X || Y)",
    );
  }

  const uncompressedXY = bitString.value.subarray(2);
  const pubKeyHash = keccak256(uncompressedXY);
  return getAddress(`0x${pubKeyHash.slice(-40)}`);
}

/**
 * Parses an ASN.1 DER-encoded ECDSA signature (`SEQUENCE { INTEGER r, INTEGER s }`)
 * and validates both components against secp256k1's curve order N.
 */
export function parseDerSignature(der: Uint8Array): { r: bigint; s: bigint } {
  const seq = readDerElement(der, 0, 0x30);
  if (seq.nextOffset !== der.length) {
    throw new Error("Trailing bytes in DER ECDSA signature");
  }

  const rEl = readDerElement(seq.value, 0, 0x02);
  const sEl = readDerElement(seq.value, rEl.nextOffset, 0x02);
  if (sEl.nextOffset !== seq.value.length) {
    throw new Error("Trailing elements in DER ECDSA signature");
  }

  const r = parseDerPositiveInteger(rEl.value);
  const s = parseDerPositiveInteger(sEl.value);

  if (r <= BigInt(0) || r >= SECP256K1_N) {
    throw new Error("DER signature r out of secp256k1 range");
  }
  if (s <= BigInt(0) || s >= SECP256K1_N) {
    throw new Error("DER signature s out of secp256k1 range");
  }

  return { r, s };
}

/**
 * Enforces EIP-2 canonical low-s normalization (`s <= secp256k1N / 2`).
 */
export function normalizeLowS(s: bigint): bigint {
  if (s <= BigInt(0) || s >= SECP256K1_N) {
    throw new Error("Signature s out of secp256k1 range");
  }
  return s > SECP256K1_HALF_N ? SECP256K1_N - s : s;
}

/**
 * Recovers the exact `yParity` (`0` or `1`) and `v` (`27n` or `28n`) for a
 * low-s normalized `(r, s)` signature over `hash` by matching `expectedAddress`.
 */
export async function recoverSignatureParity(params: {
  hash: Hex;
  r: bigint;
  s: bigint;
  expectedAddress: Address;
}): Promise<{ r: Hex; s: Hex; yParity: 0 | 1; v: bigint }> {
  const rHex = toHex(params.r, { size: 32 });
  const lowS = normalizeLowS(params.s);
  const sHex = toHex(lowS, { size: 32 });

  for (const yParity of [0, 1] as const) {
    const signature = serializeSignature({ r: rHex, s: sHex, yParity });
    try {
      const recovered = await recoverAddress({
        hash: params.hash,
        signature,
      });
      if (isAddressEqual(recovered, params.expectedAddress)) {
        return {
          r: rHex,
          s: sHex,
          yParity,
          v: yParity === 0 ? BigInt(27) : BigInt(28),
        };
      }
    } catch {
      // Try the other parity bit.
    }
  }

  throw new Error(
    "KMS signature failed parity recovery against the relayer public key",
  );
}

/**
 * Creates a viem LocalAccount backed by an AWS KMS ECC_SECG_P256K1 key.
 * Fetches the public key once to derive the Ethereum address, then signs
 * 32-byte digests via KMS ECDSA_SHA_256 with low-s normalization and exact
 * yParity/v recovery.
 */
export async function createKmsAccount(options: {
  keyId: string;
  kmsClient: KmsSignerClient;
}): Promise<LocalAccount> {
  const { keyId, kmsClient } = options;
  const pubKeyResponse = await kmsClient.send(
    new GetPublicKeyCommand({ KeyId: keyId }),
    { abortSignal: AbortSignal.timeout(KMS_CALL_TIMEOUT_MS) },
  );
  if (!pubKeyResponse.PublicKey) {
    throw new Error("AWS KMS GetPublicKey returned no PublicKey bytes");
  }

  const address = publicKeyDerToAddress(pubKeyResponse.PublicKey);

  const signDigest = async (hash: Hex) => {
    const digest = hexToBytes(hash);
    if (digest.length !== 32) {
      throw new Error(
        `KMS digest signing requires 32 bytes, got ${digest.length}`,
      );
    }

    const signResponse = await kmsClient.send(
      new SignCommand({
        KeyId: keyId,
        Message: digest,
        MessageType: "DIGEST",
        SigningAlgorithm: "ECDSA_SHA_256",
      }),
      { abortSignal: AbortSignal.timeout(KMS_CALL_TIMEOUT_MS) },
    );

    if (!signResponse.Signature) {
      throw new Error("AWS KMS Sign returned no Signature bytes");
    }

    const { r, s } = parseDerSignature(signResponse.Signature);
    return recoverSignatureParity({
      hash,
      r,
      s,
      expectedAddress: address,
    });
  };

  return toAccount({
    address,

    async sign({ hash }) {
      const sig = await signDigest(hash);
      return serializeSignature({
        r: sig.r,
        s: sig.s,
        yParity: sig.yParity,
      });
    },

    async signMessage({ message }) {
      const sig = await signDigest(hashMessage(message));
      return serializeSignature({
        r: sig.r,
        s: sig.s,
        yParity: sig.yParity,
      });
    },

    async signTypedData(typedData) {
      const sig = await signDigest(hashTypedData(typedData));
      return serializeSignature({
        r: sig.r,
        s: sig.s,
        yParity: sig.yParity,
      });
    },

    async signTransaction(transaction, { serializer } = {}) {
      const serialize = serializer ?? serializeTransaction;
      const unsigned = await serialize(transaction);
      const hash = keccak256(unsigned);
      const sig = await signDigest(hash);

      const isLegacy = getTransactionType(transaction) === "legacy";

      if (isLegacy) {
        const v =
          transaction.chainId !== undefined
            ? BigInt(sig.yParity) +
              BigInt(35) +
              BigInt(transaction.chainId) * BigInt(2)
            : sig.v;
        return serialize(transaction, {
          r: sig.r,
          s: sig.s,
          v,
        });
      }

      return serialize(transaction, {
        r: sig.r,
        s: sig.s,
        yParity: sig.yParity,
      });
    },
  });
}

function buildKmsClientConfig(): KMSClientConfig {
  const region = process.env.RELAY_AWS_REGION?.trim() || "us-east-1";
  const accessKeyId = process.env.RELAY_AWS_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.RELAY_AWS_SECRET_ACCESS_KEY?.trim();
  const sessionToken = process.env.RELAY_AWS_SESSION_TOKEN?.trim();

  if ((accessKeyId && !secretAccessKey) || (!accessKeyId && secretAccessKey)) {
    throw new Error(
      "RELAY_AWS_ACCESS_KEY_ID and RELAY_AWS_SECRET_ACCESS_KEY must both be set or both omitted",
    );
  }

  if (accessKeyId && secretAccessKey) {
    return {
      region,
      credentials: {
        accessKeyId,
        secretAccessKey,
        ...(sessionToken ? { sessionToken } : {}),
      },
    };
  }

  return { region };
}

let cachedSignerPromise: Promise<LocalAccount> | null = null;
let cachedSignerKey: string | null = null;

function currentSignerCacheKey(): string {
  const e2eKey = e2eOverride("E2E_RELAYER_PRIVATE_KEY");
  if (e2eKey) {
    return isHex(e2eKey) ? `e2e:${keccak256(e2eKey)}` : "e2e:invalid";
  }
  const keyId = process.env.RELAY_KMS_KEY_ID?.trim() || "";
  const region = process.env.RELAY_AWS_REGION?.trim() || "us-east-1";
  const hasExplicitCreds = Boolean(
    process.env.RELAY_AWS_ACCESS_KEY_ID?.trim() &&
      process.env.RELAY_AWS_SECRET_ACCESS_KEY?.trim(),
  );
  return `kms:${region}:${keyId}:${hasExplicitCreds ? "scoped" : "default"}`;
}

/**
 * Returns whether a relayer signer is configured for the current runtime
 * (either an E2E-gated local private key or an AWS KMS key ID).
 */
export function isRelaySignerConfigured(): boolean {
  const e2eKey = e2eOverride("E2E_RELAYER_PRIVATE_KEY");
  if (e2eKey && isHex(e2eKey) && e2eKey.length === 66) {
    return true;
  }
  return Boolean(process.env.RELAY_KMS_KEY_ID?.trim());
}

/**
 * Resolves the process-wide relayer viem LocalAccount.
 *
 * - In hermetic E2E builds ONLY (gated by `e2eOverride`, which requires
 *   `E2E_HERMETIC=1` + `isE2eBuild()` + `isE2eRuntime()`), honours
 *   `E2E_RELAYER_PRIVATE_KEY`.
 * - In all real builds (staging, production, dev without E2E marker), ignores
 *   `E2E_RELAYER_PRIVATE_KEY` completely and signs through AWS KMS using
 *   `RELAY_KMS_KEY_ID` and scoped `RELAY_AWS_*` credentials.
 */
export async function getRelaySigner(): Promise<LocalAccount> {
  const cacheKey = currentSignerCacheKey();
  if (cachedSignerPromise && cachedSignerKey === cacheKey) {
    return cachedSignerPromise;
  }

  const load = async (): Promise<LocalAccount> => {
    const e2eKey = e2eOverride("E2E_RELAYER_PRIVATE_KEY");
    if (e2eKey) {
      if (!isHex(e2eKey) || e2eKey.length !== 66) {
        throw new Error(
          "E2E_RELAYER_PRIVATE_KEY must be a 32-byte 0x-prefixed hex key",
        );
      }
      return privateKeyToAccount(e2eKey);
    }

    const keyId = process.env.RELAY_KMS_KEY_ID?.trim();
    if (!keyId) {
      throw new Error("RELAY_KMS_KEY_ID is not configured");
    }

    const kmsClient = new KMSClient(buildKmsClientConfig());
    return createKmsAccount({ keyId, kmsClient });
  };

  cachedSignerKey = cacheKey;
  cachedSignerPromise = load().catch((error) => {
    // Don't permanently cache transient KMS/network startup errors.
    if (cachedSignerKey === cacheKey) {
      cachedSignerPromise = null;
      cachedSignerKey = null;
    }
    throw error;
  });

  return cachedSignerPromise;
}

/** Test-only helper to clear the cached relayer signer. */
export function resetRelaySignerCache(): void {
  cachedSignerPromise = null;
  cachedSignerKey = null;
}
