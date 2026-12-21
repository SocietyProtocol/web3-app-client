import { describe, expect, it } from "vitest";
import {
  encodeAbiParameters,
  getAddress,
  hashTypedData,
  keccak256,
  toHex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { recoverTypedDataAddress } from "viem";
import {
  GAS_DRIP_EIP712_DOMAIN_NAME,
  GAS_DRIP_EIP712_DOMAIN_VERSION,
  RELAY_EIP712_DOMAIN_NAME,
  RELAY_EIP712_DOMAIN_VERSION,
  badgesEip712Domain,
  buildGasDripTypedData,
  buildInviteTypedData,
  gasDripEip712Domain,
} from "@/lib/relay-typed-data";

const CHAIN_ID = 11155111;
const BADGES = getAddress("0x12406bB6d11Cb641e100F1d8595c0C5e63F0bD47");
const USER = getAddress("0x1111111111111111111111111111111111111111");
const INVITER = getAddress("0x2222222222222222222222222222222222222222");

const EIP712_DOMAIN_TYPEHASH = keccak256(
  toHex(
    "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)",
  ),
);

function manualDomainSeparator(name: string, version: string) {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "uint256" },
        { type: "address" },
      ],
      [
        EIP712_DOMAIN_TYPEHASH,
        keccak256(toHex(name)),
        keccak256(toHex(version)),
        BigInt(CHAIN_ID),
        BADGES,
      ],
    ),
  );
}

function manualDigest(domainSeparator: `0x${string}`, structHash: `0x${string}`) {
  return keccak256(
    `0x1901${domainSeparator.slice(2)}${structHash.slice(2)}` as `0x${string}`,
  );
}

describe("relay-typed-data EIP-712 hashes", () => {
  it("Invite hash matches V1 SocietyProtocolBadges.sol INVITE_TYPEHASH verbatim", () => {
    const typehash = keccak256(
      toHex("Invite(address inviter,address invitee,uint256 nonce,uint256 expiry)"),
    );
    const structHash = keccak256(
      encodeAbiParameters(
        [
          { type: "bytes32" },
          { type: "address" },
          { type: "address" },
          { type: "uint256" },
          { type: "uint256" },
        ],
        [typehash, INVITER, USER, BigInt(7), BigInt(1_900_000_000)],
      ),
    );
    const expected = manualDigest(
      manualDomainSeparator(RELAY_EIP712_DOMAIN_NAME, RELAY_EIP712_DOMAIN_VERSION),
      structHash,
    );

    const typed = buildInviteTypedData({
      chainId: CHAIN_ID,
      verifyingContract: BADGES,
      inviter: INVITER,
      invitee: USER,
      nonce: BigInt(7),
      expiry: BigInt(1_900_000_000),
    });

    expect(typed.domain).toEqual(badgesEip712Domain(CHAIN_ID, BADGES));
    expect(hashTypedData(typed)).toBe(expected);
  });

  it("GasDrip hash uses domain-separated SocietyProtocolGasSponsor domain and round-trips ECDSA recovery", async () => {
    const typehash = keccak256(
      toHex(
        "GasDrip(address recipient,string action,uint256 maxDripWei,uint256 nonce,uint256 deadline)",
      ),
    );
    const structHash = keccak256(
      encodeAbiParameters(
        [
          { type: "bytes32" },
          { type: "address" },
          { type: "bytes32" },
          { type: "uint256" },
          { type: "uint256" },
          { type: "uint256" },
        ],
        [
          typehash,
          USER,
          keccak256(toHex("createProfile")),
          BigInt("1500000000000000"),
          BigInt(42),
          BigInt(1_900_000_600),
        ],
      ),
    );
    const expected = manualDigest(
      manualDomainSeparator(
        GAS_DRIP_EIP712_DOMAIN_NAME,
        GAS_DRIP_EIP712_DOMAIN_VERSION,
      ),
      structHash,
    );

    const typed = buildGasDripTypedData({
      chainId: CHAIN_ID,
      verifyingContract: BADGES,
      recipient: USER,
      action: "createProfile",
      maxDripWei: BigInt("1500000000000000"),
      nonce: BigInt(42),
      deadline: BigInt(1_900_000_600),
    });

    expect(typed.domain).toEqual(gasDripEip712Domain(CHAIN_ID, BADGES));
    expect(typed.domain.name).not.toBe(RELAY_EIP712_DOMAIN_NAME);
    expect(hashTypedData(typed)).toBe(expected);

    const signer = privateKeyToAccount(generatePrivateKey());
    const signerTyped = buildGasDripTypedData({
      chainId: CHAIN_ID,
      verifyingContract: BADGES,
      recipient: signer.address,
      action: "acceptInvite",
      maxDripWei: BigInt("500000000000000"),
      nonce: BigInt(99),
      deadline: BigInt(1_900_000_999),
    });
    const sig = await signer.signTypedData(signerTyped);
    const recovered = await recoverTypedDataAddress({
      ...signerTyped,
      signature: sig,
    });
    expect(recovered).toBe(signer.address);
  });
});
