import {
  type Address,
  type Hex,
  getAddress,
  isAddressEqual,
  recoverTypedDataAddress,
} from "viem";
import { referralCodeValidationSchema } from "@/validation/referralCode";
import {
  type RelayInvitePayload,
  buildInviteTypedData,
} from "@/lib/relay-typed-data";
import { isEqualCaseInsensitive } from "@/utils/string";

export type ParsedReferralCode = {
  inviter: Address;
  nonce: bigint;
  expiry: bigint;
  signature: Hex;
};

export type SetupReferralParseResult =
  | { status: "empty" }
  | { status: "invalid"; error: string }
  | {
      status: "valid";
      parsed: ParsedReferralCode;
      relayInvite: RelayInvitePayload;
    };

/**
 * Pure synchronous validation of an optional referral code entered during
 * account setup: checks hex layout, self-invitation, and expiry.
 */
export function parseSetupReferralCode(
  raw: string,
  connectedAddress?: Address,
  nowSeconds = BigInt(Math.floor(Date.now() / 1000)),
): SetupReferralParseResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { status: "empty" };
  }

  const parsedResult = referralCodeValidationSchema.safeParse(trimmed);
  if (!parsedResult.success) {
    return {
      status: "invalid",
      error: "Invalid referral code format.",
    };
  }

  const inviter = getAddress(parsedResult.data.inviter);
  const { nonce, expiry, signature } = parsedResult.data;

  if (connectedAddress && isEqualCaseInsensitive(inviter, connectedAddress)) {
    return {
      status: "invalid",
      error: "You cannot use your own referral code.",
    };
  }

  if (expiry <= nowSeconds) {
    return {
      status: "invalid",
      error: "This referral code has expired.",
    };
  }

  return {
    status: "valid",
    parsed: { inviter, nonce, expiry, signature },
    relayInvite: {
      inviter,
      inviteNonce: nonce.toString(),
      inviteExpiry: expiry.toString(),
      inviterSig: signature,
    },
  };
}

/**
 * Verifies that a parsed referral code's EIP-712 `Invite` signature was
 * actually signed by `parsed.inviter` for `invitee` on `(chainId, verifyingContract)`.
 * Tries ECDSA recovery first (EOAs & EIP-7702 EOAs), then optional ERC-1271
 * verification via `verifyTypedData`.
 */
export async function verifySetupReferralBinding(params: {
  parsed: ParsedReferralCode;
  invitee: Address;
  chainId: number;
  verifyingContract: Address;
  verifyTypedData?: (args: {
    address: Address;
    domain: ReturnType<typeof buildInviteTypedData>["domain"];
    types: ReturnType<typeof buildInviteTypedData>["types"];
    primaryType: "Invite";
    message: ReturnType<typeof buildInviteTypedData>["message"];
    signature: Hex;
  }) => Promise<boolean>;
}): Promise<{ valid: true } | { valid: false; error: string }> {
  const typedData = buildInviteTypedData({
    chainId: params.chainId,
    verifyingContract: params.verifyingContract,
    inviter: params.parsed.inviter,
    invitee: params.invitee,
    nonce: params.parsed.nonce,
    expiry: params.parsed.expiry,
  });

  try {
    const recovered = await recoverTypedDataAddress({
      ...typedData,
      signature: params.parsed.signature,
    });
    if (isAddressEqual(recovered, params.parsed.inviter)) {
      return { valid: true };
    }
  } catch {
    // Fall through to ERC-1271 check if available.
  }

  if (params.verifyTypedData) {
    try {
      const ok = await params.verifyTypedData({
        address: params.parsed.inviter,
        ...typedData,
        signature: params.parsed.signature,
      });
      if (ok) return { valid: true };
    } catch {
      // Treat failed ERC-1271 verification as unbound/invalid.
    }
  }

  return {
    valid: false,
    error: "This referral code was not issued for your connected wallet.",
  };
}
