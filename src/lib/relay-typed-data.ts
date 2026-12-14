import { type Address, type Hex, getAddress } from "viem";

export const RELAY_EIP712_DOMAIN_NAME = "SocietyProtocol";
export const RELAY_EIP712_DOMAIN_VERSION = "1";

/**
 * Exact EIP-712 domain used by SocietyProtocolBadges
 * (`__EIP712_init("SocietyProtocol", "1")`).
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
 * EIP-712 types matching SocietyProtocolBadges.sol verbatim:
 * - Invite(address inviter,address invitee,uint256 nonce,uint256 expiry)
 * - CreateProfile(address user,string metadataURI,uint256 nonce,uint256 deadline)
 * - UpdateProfileURI(address user,uint256 id,string newUri,uint256 nonce,uint256 deadline)
 * - AcceptInvite(address invitee,address inviter,uint256 inviteNonce,uint256 inviteExpiry,uint256 nonce,uint256 deadline)
 */
export const INVITE_EIP712_TYPES = {
  Invite: [
    { name: "inviter", type: "address" },
    { name: "invitee", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "expiry", type: "uint256" },
  ],
} as const;

export const CREATE_PROFILE_EIP712_TYPES = {
  CreateProfile: [
    { name: "user", type: "address" },
    { name: "metadataURI", type: "string" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export const UPDATE_PROFILE_URI_EIP712_TYPES = {
  UpdateProfileURI: [
    { name: "user", type: "address" },
    { name: "id", type: "uint256" },
    { name: "newUri", type: "string" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export const ACCEPT_INVITE_EIP712_TYPES = {
  AcceptInvite: [
    { name: "invitee", type: "address" },
    { name: "inviter", type: "address" },
    { name: "inviteNonce", type: "uint256" },
    { name: "inviteExpiry", type: "uint256" },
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

export function buildCreateProfileTypedData(params: {
  chainId: number;
  verifyingContract: Address;
  user: Address;
  metadataURI: string;
  nonce: bigint;
  deadline: bigint;
}) {
  return {
    domain: badgesEip712Domain(params.chainId, params.verifyingContract),
    types: CREATE_PROFILE_EIP712_TYPES,
    primaryType: "CreateProfile" as const,
    message: {
      user: getAddress(params.user),
      metadataURI: params.metadataURI,
      nonce: params.nonce,
      deadline: params.deadline,
    },
  };
}

export function buildUpdateProfileURITypedData(params: {
  chainId: number;
  verifyingContract: Address;
  user: Address;
  id: bigint;
  newUri: string;
  nonce: bigint;
  deadline: bigint;
}) {
  return {
    domain: badgesEip712Domain(params.chainId, params.verifyingContract),
    types: UPDATE_PROFILE_URI_EIP712_TYPES,
    primaryType: "UpdateProfileURI" as const,
    message: {
      user: getAddress(params.user),
      id: params.id,
      newUri: params.newUri,
      nonce: params.nonce,
      deadline: params.deadline,
    },
  };
}

export function buildAcceptInviteTypedData(params: {
  chainId: number;
  verifyingContract: Address;
  invitee: Address;
  inviter: Address;
  inviteNonce: bigint;
  inviteExpiry: bigint;
  nonce: bigint;
  deadline: bigint;
}) {
  return {
    domain: badgesEip712Domain(params.chainId, params.verifyingContract),
    types: ACCEPT_INVITE_EIP712_TYPES,
    primaryType: "AcceptInvite" as const,
    message: {
      invitee: getAddress(params.invitee),
      inviter: getAddress(params.inviter),
      inviteNonce: params.inviteNonce,
      inviteExpiry: params.inviteExpiry,
      nonce: params.nonce,
      deadline: params.deadline,
    },
  };
}

export type RelayAction =
  | "createProfile"
  | "updateProfileURI"
  | "acceptInvite";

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

export type RelayUpdateProfileURIArgs = {
  user: Address;
  id: string;
  newUri: string;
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
      action: "updateProfileURI";
      args: RelayUpdateProfileURIArgs;
      chainId?: number;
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
      deadline: string;
      signature: Hex;
      chainId?: number;
      invite?: RelayInvitePayload;
    }
  | {
      action: "updateProfileURI";
      args: RelayUpdateProfileURIArgs;
      deadline: string;
      signature: Hex;
      chainId?: number;
    }
  | {
      action: "acceptInvite";
      args: RelayAcceptInviteArgs;
      deadline: string;
      signature: Hex;
      chainId?: number;
    };

export type RelayDryRunResponse = {
  ok: true;
  chainId: number;
  nonce: string;
  deadlineMaxSeconds: number;
  isContractSigner: boolean;
};

export type RelaySubmitResponse = {
  hash: Hex;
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
