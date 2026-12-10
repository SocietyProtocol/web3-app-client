import {
  Address,
  Hex,
  concatHex,
  encodeAbiParameters,
  getAddress,
  hexToBytes,
  isHex,
  size,
  toHex,
} from "viem";
import {
  LIGHT_ACCOUNT_FACTORY,
  LIGHT_ACCOUNT_SALT,
  encodeCreateAccount,
} from "@/lib/smart-account";

/**
 * Signatures for an off-chain message (such as a Snapshot vote) made by the
 * Light Account v2 S and checked with EIP-1271 / EIP-6492.
 *
 * LightAccount v2 isValidSignature(hash, sig) checks
 *   _isValidSignature(getMessageHash(abi.encode(hash)), sig)
 * where getMessageHash is the EIP-712 hash of LightAccountMessage(bytes message)
 * under the domain {name "LightAccount", version "2", chainId, verifyingContract S}.
 * The owner E signs that typed data; the account signature is
 * 0x00 (EOA signature type) || ownerSig.
 */

/** ERC-6492 suffix: bytes32 0x6492...6492. */
export const EIP6492_MAGIC: Hex = `0x${"6492".repeat(16)}`;

/** Signature type byte LightAccount v2 uses for a plain ECDSA owner signature. */
const EOA_SIGNATURE_TYPE: Hex = "0x00";

export interface LightAccountTypedData {
  domain: {
    name: "LightAccount";
    version: "2";
    chainId: number;
    verifyingContract: Address;
  };
  types: {
    LightAccountMessage: readonly [
      { readonly name: "message"; readonly type: "bytes" },
    ];
  };
  primaryType: "LightAccountMessage";
  message: { message: Hex };
}

const LIGHT_ACCOUNT_MESSAGE_TYPES = {
  LightAccountMessage: [{ name: "message", type: "bytes" }],
} as const;

/**
 * Typed data the owner signs so that S accepts `digest` through
 * isValidSignature. chainId must be the chain the verifier reads S on
 * (for Snapshot: the space's network).
 */
export function lightAccountTypedData(
  account: Address,
  chainId: number,
  digest: Hex,
): LightAccountTypedData {
  if (!isHex(digest, { strict: true }) || size(digest) !== 32) {
    throw new Error("digest must be 32 bytes");
  }
  if (!Number.isSafeInteger(chainId) || chainId <= 0) {
    throw new Error("chainId must be a positive integer");
  }
  return {
    domain: {
      name: "LightAccount",
      version: "2",
      chainId,
      verifyingContract: getAddress(account),
    },
    types: LIGHT_ACCOUNT_MESSAGE_TYPES,
    primaryType: "LightAccountMessage",
    message: {
      message: encodeAbiParameters([{ type: "bytes32" }], [digest]),
    },
  };
}

/**
 * Checks a 65-byte r || s || v owner signature and maps v 0/1 to 27/28,
 * which some wallets return and OpenZeppelin ECDSA.recover rejects.
 * 64-byte compact signatures and any other v throw.
 */
export function normalizeOwnerSignature(sig: Hex): Hex {
  if (!isHex(sig, { strict: true })) {
    throw new Error("owner signature is not hex");
  }
  const bytes = hexToBytes(sig);
  if (bytes.length !== 65) {
    throw new Error(
      `owner signature must be 65 bytes, got ${bytes.length}`,
    );
  }
  const v = bytes[64];
  if (v === 27 || v === 28) return toHex(bytes);
  if (v === 0 || v === 1) {
    const out = bytes.slice();
    out[64] = v + 27;
    return toHex(out);
  }
  throw new Error(`owner signature has unsupported v ${v}`);
}

/** Account signature for LightAccount v2: 0x00 || ownerSig (66 bytes). */
export function lightAccountInnerSignature(ownerSig: Hex): Hex {
  return concatHex([EOA_SIGNATURE_TYPE, normalizeOwnerSignature(ownerSig)]);
}

/**
 * ERC-6492 wrapper so the signature also verifies while S is not deployed:
 * abi.encode(factory, createAccount(owner, salt) calldata, inner) || magic.
 * Verifiers that see a deployed S call isValidSignature with `inner`.
 */
export function wrapLightAccountSignature6492(
  owner: Address,
  inner: Hex,
  salt?: bigint,
): Hex {
  return concatHex([
    encodeAbiParameters(
      [{ type: "address" }, { type: "bytes" }, { type: "bytes" }],
      [
        LIGHT_ACCOUNT_FACTORY,
        encodeCreateAccount(owner, salt ?? LIGHT_ACCOUNT_SALT),
        inner,
      ],
    ),
    EIP6492_MAGIC,
  ]);
}

export function isEip6492Signature(sig: Hex): boolean {
  return sig.toLowerCase().endsWith(EIP6492_MAGIC.slice(2));
}
