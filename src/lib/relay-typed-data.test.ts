import { describe, expect, it } from "vitest";
import {
  concatHex,
  encodeAbiParameters,
  getAddress,
  hashTypedData,
  keccak256,
  toHex,
} from "viem";
import {
  RELAY_EIP712_DOMAIN_NAME,
  RELAY_EIP712_DOMAIN_VERSION,
  badgesEip712Domain,
  buildAcceptInviteTypedData,
  buildCreateProfileTypedData,
  buildInviteTypedData,
  buildUpdateProfileURITypedData,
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

function manualDomainSeparator(chainId: number, verifyingContract: `0x${string}`) {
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
        keccak256(toHex(RELAY_EIP712_DOMAIN_NAME)),
        keccak256(toHex(RELAY_EIP712_DOMAIN_VERSION)),
        BigInt(chainId),
        verifyingContract,
      ],
    ),
  );
}

function hashTypedDataV4(domainSeparator: `0x${string}`, structHash: `0x${string}`) {
  return keccak256(concatHex(["0x1901", domainSeparator, structHash]));
}

describe("relay-typed-data EIP-712 hashes match SocietyProtocolBadges.sol verbatim", () => {
  const domainSeparator = manualDomainSeparator(CHAIN_ID, BADGES);

  it("builds the SocietyProtocol / 1 domain", () => {
    expect(badgesEip712Domain(CHAIN_ID, BADGES)).toEqual({
      name: "SocietyProtocol",
      version: "1",
      chainId: CHAIN_ID,
      verifyingContract: BADGES,
    });
  });

  it("matches CREATE_PROFILE_TYPEHASH digest", () => {
    const metadataURI =
      "ipfs://bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy";
    const nonce = BigInt(3);
    const deadline = BigInt(1_900_000_000);

    const typedData = buildCreateProfileTypedData({
      chainId: CHAIN_ID,
      verifyingContract: BADGES,
      user: USER,
      metadataURI,
      nonce,
      deadline,
    });

    const typehash = keccak256(
      toHex(
        "CreateProfile(address user,string metadataURI,uint256 nonce,uint256 deadline)",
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
        ],
        [typehash, USER, keccak256(toHex(metadataURI)), nonce, deadline],
      ),
    );

    expect(hashTypedData(typedData)).toBe(
      hashTypedDataV4(domainSeparator, structHash),
    );
  });

  it("matches UPDATE_PROFILE_URI_TYPEHASH digest", () => {
    const id = BigInt(71);
    const newUri =
      "ipfs://bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy";
    const nonce = BigInt(4);
    const deadline = BigInt(1_900_000_100);

    const typedData = buildUpdateProfileURITypedData({
      chainId: CHAIN_ID,
      verifyingContract: BADGES,
      user: USER,
      id,
      newUri,
      nonce,
      deadline,
    });

    const typehash = keccak256(
      toHex(
        "UpdateProfileURI(address user,uint256 id,string newUri,uint256 nonce,uint256 deadline)",
      ),
    );
    const structHash = keccak256(
      encodeAbiParameters(
        [
          { type: "bytes32" },
          { type: "address" },
          { type: "uint256" },
          { type: "bytes32" },
          { type: "uint256" },
          { type: "uint256" },
        ],
        [typehash, USER, id, keccak256(toHex(newUri)), nonce, deadline],
      ),
    );

    expect(hashTypedData(typedData)).toBe(
      hashTypedDataV4(domainSeparator, structHash),
    );
  });

  it("matches ACCEPT_INVITE_TYPEHASH digest", () => {
    const inviteNonce = BigInt(42);
    const inviteExpiry = BigInt(1_900_050_000);
    const nonce = BigInt(5);
    const deadline = BigInt(1_900_000_200);

    const typedData = buildAcceptInviteTypedData({
      chainId: CHAIN_ID,
      verifyingContract: BADGES,
      invitee: USER,
      inviter: INVITER,
      inviteNonce,
      inviteExpiry,
      nonce,
      deadline,
    });

    const typehash = keccak256(
      toHex(
        "AcceptInvite(address invitee,address inviter,uint256 inviteNonce,uint256 inviteExpiry,uint256 nonce,uint256 deadline)",
      ),
    );
    const structHash = keccak256(
      encodeAbiParameters(
        [
          { type: "bytes32" },
          { type: "address" },
          { type: "address" },
          { type: "uint256" },
          { type: "uint256" },
          { type: "uint256" },
          { type: "uint256" },
        ],
        [
          typehash,
          USER,
          INVITER,
          inviteNonce,
          inviteExpiry,
          nonce,
          deadline,
        ],
      ),
    );

    expect(hashTypedData(typedData)).toBe(
      hashTypedDataV4(domainSeparator, structHash),
    );
  });

  it("matches INVITE_TYPEHASH digest", () => {
    const nonce = BigInt(99);
    const expiry = BigInt(1_900_090_000);

    const typedData = buildInviteTypedData({
      chainId: CHAIN_ID,
      verifyingContract: BADGES,
      inviter: INVITER,
      invitee: USER,
      nonce,
      expiry,
    });

    const typehash = keccak256(
      toHex(
        "Invite(address inviter,address invitee,uint256 nonce,uint256 expiry)",
      ),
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
        [typehash, INVITER, USER, nonce, expiry],
      ),
    );

    expect(hashTypedData(typedData)).toBe(
      hashTypedDataV4(domainSeparator, structHash),
    );
  });
});
