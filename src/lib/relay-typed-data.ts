import { type Address, type Hex, getAddress } from "viem";

export const RELAY_EIP712_DOMAIN_NAME = "SocietyProtocol";
export const RELAY_EIP712_DOMAIN_VERSION = "1";

export const GAS_DRIP_EIP712_DOMAIN_NAME = "SocietyProtocolGasSponsor";
export const GAS_DRIP_EIP712_DOMAIN_VERSION = "1";

/**
 * Exact EIP-712 domain used by the audited V1 SocietyProtocolBadges contract
 * (`__EIP712_init("SocietyProtocol", "1")`), used to verify off-chain Invite
 * signatures.
 */
export function badgesEip712Domain(
  chainId: number,
  verifyingContract: Address,
) {
  return {
    name: RELAY_EIP712_DOMAIN_NAME,
    version: RELAY_EIP712_DOMAIN_VERSION,
    chainId,
    verifyingContract: getAddress(verifyingContract),
  } as const;
}

/**
 * Domain-separated EIP-712 domain used exclusively for off-chain gas-drip
 * claim signatures so they can never collide with on-chain Badges structs.
 */
export function gasDripEip712Domain(
  chainId: number,
  verifyingContract: Address,
) {
  return {
    name: GAS_DRIP_EIP712_DOMAIN_NAME,
    version: GAS_DRIP_EIP712_DOMAIN_VERSION,
    chainId,
    verifyingContract: getAddress(verifyingContract),
  } as const;
}

/**
 * EIP-712 types matching V1 SocietyProtocolBadges.sol verbatim:
 * - Invite(address inviter,address invitee,uint256 nonce,uint256 expiry)
 */
export const INVITE_EIP712_TYPES = {
  Invite: [
    { name: "inviter", type: "address" },
    { name: "invitee", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "expiry", type: "uint256" },
  ],
} as const;

/**
 * EIP-712 claim signed by a user to request a one-time native ETH gas drip to
 * their own wallet address `recipient` before submitting an audited V1 call.
 */
export const GAS_DRIP_EIP712_TYPES = {
  GasDrip: [
    { name: "recipient", type: "address" },
    { name: "action", type: "string" },
    { name: "maxDripWei", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export function buildInviteTypedData(params: {
  chainId: number;
  verifyingContract: Address;
  inviter: Address;
  invitee: Address;
  nonce: bigint;
  expiry: bigint;
}) {
  return {
    domain: badgesEip712Domain(params.chainId, params.verifyingContract),
    types: INVITE_EIP712_TYPES,
    primaryType: "Invite" as const,
    message: {
      inviter: getAddress(params.inviter),
      invitee: getAddress(params.invitee),
      nonce: params.nonce,
      expiry: params.expiry,
    },
  };
}

export function buildGasDripTypedData(params: {
  chainId: number;
  verifyingContract: Address;
  recipient: Address;
  action: RelayAction;
  maxDripWei: bigint;
  nonce: bigint;
  deadline: bigint;
}) {
  return {
    domain: gasDripEip712Domain(params.chainId, params.verifyingContract),
    types: GAS_DRIP_EIP712_TYPES,
    primaryType: "GasDrip" as const,
    message: {
      recipient: getAddress(params.recipient),
      action: params.action,
      maxDripWei: params.maxDripWei,
      nonce: params.nonce,
      deadline: params.deadline,
    },
  };
}

/**
 * Actions eligible for native ETH gas-drip sponsorship.
 * Repeatable actions such as `updateProfileURI` are intentionally excluded so
 * existing profile holders cannot use the gas drip as an ETH faucet.
 */
export type RelayAction = "createProfile" | "acceptInvite";

export type RelayInvitePayload = {
  inviter: Address;
  inviteNonce: string;
  inviteExpiry: string;
  inviterSig: Hex;
};

export type RelayCreateProfileArgs = {
  user: Address;
  metadataURI: string;
};

export type RelayAcceptInviteArgs = {
  invitee: Address;
  inviter: Address;
  inviteNonce: string;
  inviteExpiry: string;
  inviterSig: Hex;
};

export type RelayDryRunRequest =
  | {
      action: "createProfile";
      args: RelayCreateProfileArgs;
      chainId?: number;
      invite?: RelayInvitePayload;
    }
  | {
      action: "acceptInvite";
      args: RelayAcceptInviteArgs;
      chainId?: number;
    };

export type RelaySubmitRequest =
  | {
      action: "createProfile";
      args: RelayCreateProfileArgs;
      maxDripWei: string;
      nonce: string;
      deadline: string;
      signature: Hex;
      chainId?: number;
      invite?: RelayInvitePayload;
    }
  | {
      action: "acceptInvite";
      args: RelayAcceptInviteArgs;
      maxDripWei: string;
      nonce: string;
      deadline: string;
      signature: Hex;
      chainId?: number;
    };

export type RelayDryRunResponse = {
  ok: true;
  chainId: number;
  dripWei: string;
  maxDripWei: string;
  requiredWei: string;
  userBalanceWei: string;
  nonce: string;
  deadlineMaxSeconds: number;
  includesAcceptInvite: boolean;
  isContractSigner: boolean;
};

export type RelaySubmitResponse = {
  hash: Hex;
  dripWei: string;
};

export type RelayHealthResponse = {
  enabled: boolean;
  chainId: number;
  address: Address | null;
  balanceWei: string | null;
  lowBalance: boolean;
};

export type RelayErrorBody = {
  error: {
    code: number;
    message: string;
  };
};
