import { describe, expect, it, vi } from "vitest";
import { getAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { generateReferralCode } from "@/utils/referralCode";
import { buildInviteTypedData } from "@/lib/relay-typed-data";
import {
  parseSetupReferralCode,
  verifySetupReferralBinding,
} from "@/components/AccountSetup/referralSetup";

const SEPOLIA = 11155111;
const BADGES = getAddress("0x12406bB6d11Cb641e100F1d8595c0C5e63F0bD47");
const NOW = BigInt(1_800_000_000);

const inviter = privateKeyToAccount(generatePrivateKey());
const invitee = privateKeyToAccount(generatePrivateKey());
const otherWallet = privateKeyToAccount(generatePrivateKey());

async function createCodeFor(
  targetInvitee: `0x${string}`,
  expiry = NOW + BigInt(3600),
  nonce = BigInt(42),
) {
  const sig = await inviter.signTypedData(
    buildInviteTypedData({
      chainId: SEPOLIA,
      verifyingContract: BADGES,
      inviter: inviter.address,
      invitee: targetInvitee,
      nonce,
      expiry,
    }),
  );
  return generateReferralCode(sig, inviter.address, nonce, expiry);
}

describe("AccountSetup referralSetup helpers", () => {
  it("treats empty or whitespace referral codes as optional", () => {
    expect(parseSetupReferralCode("", invitee.address, NOW)).toEqual({
      status: "empty",
    });
    expect(parseSetupReferralCode("   ", invitee.address, NOW)).toEqual({
      status: "empty",
    });
  });

  it("rejects malformed referral codes, self-referrals, and expired codes", async () => {
    expect(parseSetupReferralCode("not-a-code", invitee.address, NOW)).toEqual({
      status: "invalid",
      error: "Invalid referral code format.",
    });

    const selfCode = await createCodeFor(inviter.address);
    expect(parseSetupReferralCode(selfCode, inviter.address, NOW)).toEqual({
      status: "invalid",
      error: "You cannot use your own referral code.",
    });

    const expiredCode = await createCodeFor(invitee.address, NOW - BigInt(10));
    expect(parseSetupReferralCode(expiredCode, invitee.address, NOW)).toEqual({
      status: "invalid",
      error: "This referral code has expired.",
    });
  });

  it("accepts a valid referral code issued for the connected wallet and rejects one issued for another wallet", async () => {
    const code = await createCodeFor(invitee.address);
    const parsed = parseSetupReferralCode(code, invitee.address, NOW);
    expect(parsed.status).toBe("valid");
    if (parsed.status !== "valid") return;

    expect(parsed.relayInvite).toEqual({
      inviter: inviter.address,
      inviteNonce: "42",
      inviteExpiry: (NOW + BigInt(3600)).toString(),
      inviterSig: parsed.parsed.signature,
    });

    // Matching connected wallet passes binding check
    const goodBinding = await verifySetupReferralBinding({
      parsed: parsed.parsed,
      invitee: invitee.address,
      chainId: SEPOLIA,
      verifyingContract: BADGES,
    });
    expect(goodBinding).toEqual({ valid: true });

    // Different connected wallet fails binding check with helpful error
    const wrongBinding = await verifySetupReferralBinding({
      parsed: parsed.parsed,
      invitee: otherWallet.address,
      chainId: SEPOLIA,
      verifyingContract: BADGES,
    });
    expect(wrongBinding).toEqual({
      valid: false,
      error: "This referral code was not issued for your connected wallet.",
    });
  });

  it("supports deployed ERC-1271 inviters via optional verifyTypedData fallback", async () => {
    const code = await createCodeFor(otherWallet.address);
    const parsed = parseSetupReferralCode(code, invitee.address, NOW);
    expect(parsed.status).toBe("valid");
    if (parsed.status !== "valid") return;

    const verifyTypedData = vi.fn(async () => true);
    const res = await verifySetupReferralBinding({
      parsed: parsed.parsed,
      invitee: invitee.address,
      chainId: SEPOLIA,
      verifyingContract: BADGES,
      verifyTypedData,
    });
    expect(res).toEqual({ valid: true });
    expect(verifyTypedData).toHaveBeenCalledTimes(1);
  });
});
