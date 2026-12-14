import { describe, expect, it } from "vitest";
import { Address, encodeFunctionData, getAddress } from "viem";
import { contracts } from "@/consts/contracts";
import {
  MAX_FEE_PER_GAS,
  MAX_MINT_RECIPIENTS,
  MAX_PRIORITY_FEE_PER_GAS,
  MAX_PROFILE_URI_LENGTH,
  SPONSORED_BADGES_ABI,
  SPONSORED_BADGE_FUNCTIONS,
  SPONSORED_MINT_BADGE_IDS,
  badgesAddress,
  feeWithinSponsorshipCaps,
  isSponsoredBadgesCall,
  isSponsoredCall,
  profileMetadataUriAllowed,
  sponsoredBadgesFunctionName,
  supportedSponsorshipChainId,
} from "@/lib/sponsorship-policy";

const RECIPIENT = getAddress("0x0000000000000000000000000000000000000001");
const GATEWAY_CIDV1_URI =
  "https://ipfs.filebase.io/ipfs/bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku";
const GATEWAY_CIDV0_URI =
  "https://ipfs.filebase.io/ipfs/QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG";
const IPFS_CIDV0_URI =
  "ipfs://QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG";
const IPFS_CIDV1_URI =
  "ipfs://bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku";

const SEPOLIA = 11155111;
const MAINNET = 1;

describe("chain and badges target helpers", () => {
  it("recognizes Ethereum mainnet and Sepolia only", () => {
    expect(supportedSponsorshipChainId(MAINNET)).toBe(true);
    expect(supportedSponsorshipChainId(SEPOLIA)).toBe(true);
    expect(supportedSponsorshipChainId(10)).toBe(false);
    expect(supportedSponsorshipChainId(0)).toBe(false);
  });

  it("returns the Badges address for supported chains", () => {
    expect(badgesAddress(MAINNET)).toBe(contracts.badges.mainnet);
    expect(badgesAddress(SEPOLIA)).toBe(contracts.badges.sepolia);
    expect(badgesAddress(137)).toBeUndefined();
  });

  it("lists the three unconditionally sponsored badge functions and no default mints", () => {
    expect(SPONSORED_BADGE_FUNCTIONS).toEqual([
      "createProfile",
      "updateProfileURI",
      "acceptInvite",
    ]);
    expect(SPONSORED_MINT_BADGE_IDS).toEqual([]);
  });
});

describe("profileMetadataUriAllowed", () => {
  it("accepts Filebase gateway and ipfs:// URIs with CIDv0 or CIDv1", () => {
    expect(profileMetadataUriAllowed(GATEWAY_CIDV1_URI)).toBe(true);
    expect(profileMetadataUriAllowed(GATEWAY_CIDV0_URI)).toBe(true);
    expect(profileMetadataUriAllowed(IPFS_CIDV0_URI)).toBe(true);
    expect(profileMetadataUriAllowed(IPFS_CIDV1_URI)).toBe(true);
  });

  it("rejects lookalike hosts, other gateways, paths, junk CIDs, and oversized URIs", () => {
    expect(profileMetadataUriAllowed("")).toBe(false);
    expect(
      profileMetadataUriAllowed(
        GATEWAY_CIDV1_URI.replace("ipfs.filebase.io", "ipfsXfilebase.io"),
      ),
    ).toBe(false);
    expect(
      profileMetadataUriAllowed(
        "https://evil.example/ipfs/QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG",
      ),
    ).toBe(false);
    expect(profileMetadataUriAllowed(`${IPFS_CIDV0_URI}/extra`)).toBe(false);
    expect(profileMetadataUriAllowed(`${GATEWAY_CIDV0_URI}?foo=bar`)).toBe(
      false,
    );
    expect(profileMetadataUriAllowed("ipfs://profile")).toBe(false);
    expect(profileMetadataUriAllowed("ipfs://Qmshort")).toBe(false);

    const oversized = `ipfs://b${"a".repeat(MAX_PROFILE_URI_LENGTH)}`;
    expect(oversized.length).toBeGreaterThan(MAX_PROFILE_URI_LENGTH);
    expect(profileMetadataUriAllowed(oversized)).toBe(false);
  });
});

describe("isSponsoredCall", () => {
  const createProfileData = (uri: string) =>
    encodeFunctionData({
      abi: SPONSORED_BADGES_ABI,
      functionName: "createProfile",
      args: [uri],
    });

  const updateProfileData = (id: bigint, uri: string) =>
    encodeFunctionData({
      abi: SPONSORED_BADGES_ABI,
      functionName: "updateProfileURI",
      args: [id, uri],
    });

  const acceptInviteData = encodeFunctionData({
    abi: SPONSORED_BADGES_ABI,
    functionName: "acceptInvite",
    args: [RECIPIENT, BigInt(1), BigInt(2), "0x1234"],
  });

  const mintData = (id: bigint, amount: bigint) =>
    encodeFunctionData({
      abi: SPONSORED_BADGES_ABI,
      functionName: "mint",
      args: [RECIPIENT, id, amount, "0x"],
    });

  const mintToMultipleData = (
    recipients: readonly Address[],
    id: bigint,
    amount: bigint,
  ) =>
    encodeFunctionData({
      abi: SPONSORED_BADGES_ABI,
      functionName: "mintToMultiple",
      args: [recipients, id, amount, "0x"],
    });

  it("aliases isSponsoredBadgesCall to isSponsoredCall", () => {
    expect(isSponsoredBadgesCall).toBe(isSponsoredCall);
  });

  it("sponsors createProfile, updateProfileURI, and acceptInvite on mainnet and Sepolia", () => {
    expect(
      isSponsoredCall({
        chainId: SEPOLIA,
        to: contracts.badges.sepolia,
        data: createProfileData(GATEWAY_CIDV1_URI),
      }),
    ).toBe(true);
    expect(
      isSponsoredCall({
        chainId: MAINNET,
        to: contracts.badges.mainnet.toLowerCase() as Address,
        data: createProfileData(IPFS_CIDV0_URI),
      }),
    ).toBe(true);
    expect(
      isSponsoredCall({
        chainId: SEPOLIA,
        to: contracts.badges.sepolia,
        data: updateProfileData(BigInt(42), IPFS_CIDV1_URI),
      }),
    ).toBe(true);
    expect(
      isSponsoredCall({
        chainId: SEPOLIA,
        to: contracts.badges.sepolia,
        data: acceptInviteData,
      }),
    ).toBe(true);
  });

  it("refuses profile writes with disallowed metadata URIs", () => {
    expect(
      isSponsoredCall({
        chainId: SEPOLIA,
        to: contracts.badges.sepolia,
        data: createProfileData("https://evil.example/meta.json"),
      }),
    ).toBe(false);
    expect(
      isSponsoredCall({
        chainId: SEPOLIA,
        to: contracts.badges.sepolia,
        data: updateProfileData(BigInt(1), "ipfs://not-a-cid"),
      }),
    ).toBe(false);
  });

  it("enforces the mint badge allowlist, single-unit amount, and recipient cap", () => {
    const allowed = { mintBadgeIds: [BigInt(26)] };
    const singleMint = mintData(BigInt(26), BigInt(1));

    expect(
      isSponsoredCall({
        chainId: SEPOLIA,
        to: contracts.badges.sepolia,
        data: singleMint,
      }),
    ).toBe(false);
    expect(
      isSponsoredCall(
        { chainId: SEPOLIA, to: contracts.badges.sepolia, data: singleMint },
        allowed,
      ),
    ).toBe(true);
    expect(
      isSponsoredCall(
        {
          chainId: SEPOLIA,
          to: contracts.badges.sepolia,
          data: mintData(BigInt(99), BigInt(1)),
        },
        allowed,
      ),
    ).toBe(false);
    expect(
      isSponsoredCall(
        {
          chainId: SEPOLIA,
          to: contracts.badges.sepolia,
          data: mintData(BigInt(26), BigInt(2)),
        },
        allowed,
      ),
    ).toBe(false);

    const maxRecipients = Array.from(
      { length: MAX_MINT_RECIPIENTS },
      () => RECIPIENT,
    );
    expect(
      isSponsoredCall(
        {
          chainId: SEPOLIA,
          to: contracts.badges.sepolia,
          data: mintToMultipleData(maxRecipients, BigInt(26), BigInt(1)),
        },
        allowed,
      ),
    ).toBe(true);
    expect(
      isSponsoredCall(
        {
          chainId: SEPOLIA,
          to: contracts.badges.sepolia,
          data: mintToMultipleData([], BigInt(26), BigInt(1)),
        },
        allowed,
      ),
    ).toBe(false);
    expect(
      isSponsoredCall(
        {
          chainId: SEPOLIA,
          to: contracts.badges.sepolia,
          data: mintToMultipleData(
            [...maxRecipients, RECIPIENT],
            BigInt(26),
            BigInt(1),
          ),
        },
        allowed,
      ),
    ).toBe(false);
    expect(
      isSponsoredCall(
        {
          chainId: SEPOLIA,
          to: contracts.badges.sepolia,
          data: mintToMultipleData([RECIPIENT], BigInt(26), BigInt(2)),
        },
        allowed,
      ),
    ).toBe(false);
  });

  it("refuses value transfers, wrong chains, non-Badges contracts, and unknown calls", () => {
    const validData = createProfileData(GATEWAY_CIDV1_URI);

    expect(
      isSponsoredCall({
        chainId: SEPOLIA,
        to: contracts.badges.sepolia,
        data: validData,
        value: BigInt(1),
      }),
    ).toBe(false);
    expect(
      isSponsoredCall({
        chainId: 10,
        to: contracts.badges.mainnet,
        data: validData,
      }),
    ).toBe(false);
    expect(
      isSponsoredCall({
        chainId: MAINNET,
        to: contracts.badges.sepolia,
        data: validData,
      }),
    ).toBe(false);
    expect(
      isSponsoredCall({
        chainId: SEPOLIA,
        to: contracts.communityRegistry.sepolia,
        data: validData,
      }),
    ).toBe(false);
    expect(
      isSponsoredCall({
        chainId: SEPOLIA,
        to: contracts.badges.sepolia,
        data: "0x",
      }),
    ).toBe(false);
    expect(
      isSponsoredCall({
        chainId: SEPOLIA,
        to: contracts.badges.sepolia,
        data: "0xdeadbeef",
      }),
    ).toBe(false);
  });
});

describe("sponsoredBadgesFunctionName", () => {
  it("decodes known Badges functions on the matching chain", () => {
    const data = encodeFunctionData({
      abi: SPONSORED_BADGES_ABI,
      functionName: "createProfile",
      args: [GATEWAY_CIDV1_URI],
    });
    expect(
      sponsoredBadgesFunctionName({
        chainId: SEPOLIA,
        to: contracts.badges.sepolia,
        data,
      }),
    ).toBe("createProfile");
    expect(
      sponsoredBadgesFunctionName({
        chainId: MAINNET,
        to: contracts.badges.sepolia,
        data,
      }),
    ).toBeUndefined();
    expect(
      sponsoredBadgesFunctionName({
        chainId: SEPOLIA,
        to: contracts.badges.sepolia,
        data: "0xdeadbeef",
      }),
    ).toBeUndefined();
  });
});

describe("feeWithinSponsorshipCaps", () => {
  it("accepts fees at or below the chain ceilings and omitted fields", () => {
    expect(feeWithinSponsorshipCaps({}, MAINNET)).toEqual({ ok: true });
    expect(
      feeWithinSponsorshipCaps(
        {
          maxFeePerGas: MAX_FEE_PER_GAS[MAINNET],
          maxPriorityFeePerGas: MAX_PRIORITY_FEE_PER_GAS[MAINNET],
        },
        MAINNET,
      ),
    ).toEqual({ ok: true });
    expect(
      feeWithinSponsorshipCaps(
        {
          maxFeePerGas: MAX_FEE_PER_GAS[SEPOLIA],
          maxPriorityFeePerGas: MAX_PRIORITY_FEE_PER_GAS[SEPOLIA],
        },
        SEPOLIA,
      ),
    ).toEqual({ ok: true });
  });

  it("refuses fees above the chain ceiling, negative fees, and unknown chains", () => {
    expect(
      feeWithinSponsorshipCaps(
        { maxFeePerGas: MAX_FEE_PER_GAS[MAINNET] + BigInt(1) },
        MAINNET,
      ),
    ).toEqual({
      ok: false,
      reason: "maxFeePerGas is above the sponsorship cap",
    });
    expect(
      feeWithinSponsorshipCaps(
        { maxPriorityFeePerGas: MAX_PRIORITY_FEE_PER_GAS[SEPOLIA] + BigInt(1) },
        SEPOLIA,
      ),
    ).toEqual({
      ok: false,
      reason: "maxPriorityFeePerGas is above the sponsorship cap",
    });
    expect(
      feeWithinSponsorshipCaps({ maxFeePerGas: BigInt(-1) }, MAINNET).ok,
    ).toBe(false);
    expect(
      feeWithinSponsorshipCaps({ maxPriorityFeePerGas: BigInt(-1) }, SEPOLIA)
        .ok,
    ).toBe(false);
    expect(
      feeWithinSponsorshipCaps({ maxFeePerGas: BigInt(1) }, 10),
    ).toEqual({
      ok: false,
      reason: "Sponsorship is only enabled on Ethereum and Sepolia",
    });
  });
});
