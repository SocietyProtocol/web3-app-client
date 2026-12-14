import {
  Address,
  Hex,
  decodeFunctionData,
  getAddress,
  isAddress,
  isAddressEqual,
} from "viem";
import { contracts } from "@/consts/contracts";
import { URLS } from "@/consts/urls";

const ETHEREUM = 1;
const SEPOLIA = 11155111;

export type SupportedSponsorshipChainId = typeof ETHEREUM | typeof SEPOLIA;

export function supportedSponsorshipChainId(
  chainId: number,
): chainId is SupportedSponsorshipChainId {
  return chainId === ETHEREUM || chainId === SEPOLIA;
}

export function badgesAddress(chainId: number): Address | undefined {
  if (chainId === ETHEREUM) return contracts.badges.mainnet;
  if (chainId === SEPOLIA) return contracts.badges.sepolia;
  return undefined;
}

/**
 * Onboarding mints Society will pay for, besides the profile badge that
 * createProfile mints itself. Empty until a badge id is added here.
 * mint and mintToMultiple are refused while this list is empty.
 */
export const SPONSORED_MINT_BADGE_IDS: readonly bigint[] = [];

export const MAX_MINT_RECIPIENTS = 20;
export const MAX_PROFILE_URI_LENGTH = 256;

/**
 * Badges contract functions that Society sponsors unconditionally (subject to
 * argument validation such as profileMetadataUriAllowed).
 */
export const SPONSORED_BADGE_FUNCTIONS = [
  "createProfile",
  "updateProfileURI",
  "acceptInvite",
] as const;

export type SponsoredBadgeFunctionName =
  (typeof SPONSORED_BADGE_FUNCTIONS)[number];

/**
 * /api/profile pins metadata and returns `${URLS.IPFS_GATEWAY}/${cid}`.
 * Sponsored profile writes may only carry that shape or ipfs://cid.
 * CIDv0 (Qm + base58btc) or CIDv1 in base32 (b + [a-z2-7]).
 */
const CID_PATTERN = "(?:Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{50,200})";
const PROFILE_URI_PATTERN = new RegExp(
  `^(?:ipfs://|${URLS.IPFS_GATEWAY.replace(/\./g, "\\.")}/)${CID_PATTERN}$`,
);

export function profileMetadataUriAllowed(uri: string): boolean {
  return uri.length <= MAX_PROFILE_URI_LENGTH && PROFILE_URI_PATTERN.test(uri);
}

export const SPONSORED_BADGES_ABI = [
  {
    type: "function",
    name: "createProfile",
    stateMutability: "nonpayable",
    inputs: [{ name: "metadataURI", type: "string" }],
    outputs: [{ name: "pid", type: "uint256" }],
  },
  {
    type: "function",
    name: "updateProfileURI",
    stateMutability: "nonpayable",
    inputs: [
      { name: "id", type: "uint256" },
      { name: "newUri", type: "string" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "acceptInvite",
    stateMutability: "nonpayable",
    inputs: [
      { name: "inviter", type: "address" },
      { name: "nonce", type: "uint256" },
      { name: "expiry", type: "uint256" },
      { name: "signature", type: "bytes" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "mint",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "id", type: "uint256" },
      { name: "amount", type: "uint256" },
      { name: "data", type: "bytes" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "mintToMultiple",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address[]" },
      { name: "id", type: "uint256" },
      { name: "amount", type: "uint256" },
      { name: "data", type: "bytes" },
    ],
    outputs: [],
  },
] as const;

export type SponsoredBadgesDecodedFunctionName =
  (typeof SPONSORED_BADGES_ABI)[number]["name"];

export type SponsoredCallInput = {
  chainId: number;
  to: Address;
  data: Hex;
  value?: bigint;
};

function sameAddress(left: Address, right: Address): boolean {
  if (!isAddress(left) || !isAddress(right)) return false;
  return isAddressEqual(getAddress(left), getAddress(right));
}

function mintIdAllowed(id: bigint, mintBadgeIds: readonly bigint[]): boolean {
  return mintBadgeIds.some((allowed) => allowed === id);
}

/**
 * Decodes the Badges function name if `call` targets the Badges contract on
 * `chainId` and matches one of the known sponsorable ABI entries.
 */
export function sponsoredBadgesFunctionName(
  call: Pick<SponsoredCallInput, "chainId" | "to" | "data">,
): SponsoredBadgesDecodedFunctionName | undefined {
  const badges = badgesAddress(call.chainId);
  if (!badges || !sameAddress(call.to, badges)) return undefined;
  if (!call.data || call.data === "0x") return undefined;
  try {
    return decodeFunctionData({ abi: SPONSORED_BADGES_ABI, data: call.data })
      .functionName;
  } catch {
    return undefined;
  }
}

/**
 * Pure sponsorship allowlist check for a single Badges contract call.
 * Accepts `createProfile` and `updateProfileURI` with allowed IPFS metadata
 * URIs, `acceptInvite`, and (when `mintBadgeIds` is non-empty) single-unit
 * `mint` / `mintToMultiple` calls for listed badge IDs. Rejects ETH transfers,
 * unsupported chains, and non-Badges targets.
 */
export function isSponsoredCall(
  call: SponsoredCallInput,
  options?: { mintBadgeIds?: readonly bigint[] },
): boolean {
  if (!supportedSponsorshipChainId(call.chainId)) return false;
  const badges = badgesAddress(call.chainId);
  const value = call.value ?? BigInt(0);
  if (!badges || !sameAddress(call.to, badges) || value !== BigInt(0)) {
    return false;
  }
  if (!call.data || call.data === "0x") return false;

  const mintBadgeIds = options?.mintBadgeIds ?? SPONSORED_MINT_BADGE_IDS;

  try {
    const decoded = decodeFunctionData({
      abi: SPONSORED_BADGES_ABI,
      data: call.data,
    });
    if (decoded.functionName === "createProfile") {
      return profileMetadataUriAllowed(decoded.args[0]);
    }
    if (decoded.functionName === "updateProfileURI") {
      return profileMetadataUriAllowed(decoded.args[1]);
    }
    if (decoded.functionName === "acceptInvite") return true;
    if (decoded.functionName === "mint") {
      const [, id, amount] = decoded.args;
      return amount === BigInt(1) && mintIdAllowed(id, mintBadgeIds);
    }
    if (decoded.functionName === "mintToMultiple") {
      const [recipients, id, amount] = decoded.args;
      return (
        amount === BigInt(1) &&
        recipients.length > 0 &&
        recipients.length <= MAX_MINT_RECIPIENTS &&
        mintIdAllowed(id, mintBadgeIds)
      );
    }
    return false;
  } catch {
    return false;
  }
}

/** Alias kept for compatibility with existing callers. */
export const isSponsoredBadgesCall = isSponsoredCall;

const GWEI = BigInt(1_000_000_000);

/** Mainnet fee ceilings. Sepolia fees swing far wider and cost nothing. */
export const MAX_FEE_PER_GAS: Record<number, bigint> = {
  1: BigInt(100) * GWEI,
  11155111: BigInt(2_000) * GWEI,
};

export const MAX_PRIORITY_FEE_PER_GAS: Record<number, bigint> = {
  1: BigInt(10) * GWEI,
  11155111: BigInt(200) * GWEI,
};

/**
 * Checks whether gas fee parameters stay within the sponsorship ceilings for
 * `chainId`. Omitted fee fields pass; unknown chains and negative fees are
 * refused.
 */
export function feeWithinSponsorshipCaps(
  fees: { maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint },
  chainId: number,
): { ok: true } | { ok: false; reason: string } {
  const maxFeeCeiling = MAX_FEE_PER_GAS[chainId];
  const maxPriorityCeiling = MAX_PRIORITY_FEE_PER_GAS[chainId];
  if (maxFeeCeiling === undefined || maxPriorityCeiling === undefined) {
    return {
      ok: false,
      reason: "Sponsorship is only enabled on Ethereum and Sepolia",
    };
  }
  if (fees.maxFeePerGas !== undefined) {
    if (fees.maxFeePerGas < BigInt(0)) {
      return {
        ok: false,
        reason: "maxFeePerGas must be non-negative",
      };
    }
    if (fees.maxFeePerGas > maxFeeCeiling) {
      return {
        ok: false,
        reason: "maxFeePerGas is above the sponsorship cap",
      };
    }
  }
  if (fees.maxPriorityFeePerGas !== undefined) {
    if (fees.maxPriorityFeePerGas < BigInt(0)) {
      return {
        ok: false,
        reason: "maxPriorityFeePerGas must be non-negative",
      };
    }
    if (fees.maxPriorityFeePerGas > maxPriorityCeiling) {
      return {
        ok: false,
        reason: "maxPriorityFeePerGas is above the sponsorship cap",
      };
    }
  }
  return { ok: true };
}
