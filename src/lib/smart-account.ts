import {
  Address,
  Hex,
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionData,
  getAddress,
  getContractAddress,
  isAddress,
  isAddressEqual,
  keccak256,
  pad,
  toBytes,
  toHex,
} from "viem";
import { contracts } from "@/consts/contracts";
import {
  MAX_PROFILE_URI_LENGTH,
  SPONSORED_BADGES_ABI,
  SPONSORED_MINT_BADGE_IDS,
  badgesAddress,
  isSponsoredBadgesCall,
  isSponsoredCall,
  profileMetadataUriAllowed,
  sponsoredBadgesFunctionName,
  supportedSponsorshipChainId,
} from "@/lib/sponsorship-policy";

export {
  MAX_PROFILE_URI_LENGTH,
  SPONSORED_MINT_BADGE_IDS,
  badgesAddress,
  isSponsoredBadgesCall,
  profileMetadataUriAllowed,
  supportedSponsorshipChainId as supportedAaChainId,
};

/**
 * Path C. MetaMask stays the owner. The Outpost identity is a new
 * Light Account v2 (EntryPoint 0.7) at salt 0.
 * S = LightAccountFactory.getAddress(owner, 0).
 */
export const LIGHT_ACCOUNT_FACTORY: Address =
  "0x0000000000400CdFef5E2714E63d8040b700BC24";
export const LIGHT_ACCOUNT_IMPLEMENTATION: Address =
  "0x8E8e658E22B12ada97B402fF0b044D6A325013C7";
export const ENTRY_POINT_V07: Address =
  "0x0000000071727De22E5E9d8BAf0edAc6f37da032";
export const SPONSORSHIP_POLICY_ID = "sp_eager_ricochet";
export const LIGHT_ACCOUNT_SALT = BigInt(0);
/** EIP-1967 implementation slot: keccak256("eip1967.proxy.implementation") - 1. */
export const ERC1967_IMPLEMENTATION_SLOT: Hex =
  "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";

const ETHEREUM = 1;
const SEPOLIA = 11155111;

const MAX_BATCH_CALLS = 4;

const executeAbi = [
  {
    type: "function",
    name: "execute",
    stateMutability: "nonpayable",
    inputs: [
      { name: "dest", type: "address" },
      { name: "value", type: "uint256" },
      { name: "func", type: "bytes" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "executeBatch",
    stateMutability: "nonpayable",
    inputs: [
      { name: "dest", type: "address[]" },
      { name: "value", type: "uint256[]" },
      { name: "func", type: "bytes[]" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "executeBatch",
    stateMutability: "nonpayable",
    inputs: [
      { name: "dest", type: "address[]" },
      { name: "func", type: "bytes[]" },
    ],
    outputs: [],
  },
] as const;

const createAccountAbi = [
  {
    type: "function",
    name: "createAccount",
    stateMutability: "nonpayable",
    inputs: [
      { name: "owner", type: "address" },
      { name: "salt", type: "uint256" },
    ],
    outputs: [{ name: "account", type: "address" }],
  },
] as const;

export function relayTarget(chainId: number, to: Address): boolean {
  const badges = badgesAddress(chainId);
  const registry =
    chainId === ETHEREUM
      ? contracts.communityRegistry.mainnet
      : chainId === SEPOLIA
        ? contracts.communityRegistry.sepolia
        : undefined;
  if (!registry && !badges) return false;
  return [badges, registry].some(
    (allowed) => allowed && sameAddress(to, allowed),
  );
}

/**
 * Init code of Solady LibClone's minimal ERC-1967 proxy, as vendored by
 * Light Account v2.0.0. Hash is keccak256 of the 95 bytes CREATE2 uses.
 */
export function lightAccountInitCode(implementation: Address = LIGHT_ACCOUNT_IMPLEMENTATION): Hex {
  const mem = new Uint8Array(0x80);
  const writeWord = (offset: number, word: Hex) => {
    mem.set(toBytes(pad(word, { size: 32 })), offset);
  };
  writeWord(
    0x60,
    "0xcc3735a920a3ca505d382bbc545af43d6000803e6038573d6000fd5b3d6000f3",
  );
  writeWord(
    0x40,
    "0x5155f3363d3d373d3d363d7f360894a13ba1a3210667c828492db98dca3e2076",
  );
  writeWord(0x20, "0x6009");
  mem.set(toBytes(pad(implementation, { size: 32 })), 0x1e);
  writeWord(0x0a, "0x603d3d8160223d3973");
  return toHex(mem.slice(0x21, 0x21 + 0x5f));
}

/**
 * Runtime code the factory leaves at S: the init code minus its 34-byte
 * constructor prefix. It does not embed the implementation, so the
 * implementation slot must be read separately.
 */
export const LIGHT_ACCOUNT_PROXY_RUNTIME_CODE: Hex = `0x${lightAccountInitCode().slice(2 + 34 * 2)}`;

export function lightAccountAddress(
  owner: Address,
  salt: bigint = LIGHT_ACCOUNT_SALT,
): Address {
  const combinedSalt = keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "uint256" }],
      [getAddress(owner), salt],
    ),
  );
  return getContractAddress({
    opcode: "CREATE2",
    from: LIGHT_ACCOUNT_FACTORY,
    salt: combinedSalt,
    bytecode: lightAccountInitCode(),
  });
}

export type AccountCall = { to: Address; value: bigint; data: Hex };
type InnerCall = AccountCall;

function sameAddress(left: Address, right: Address) {
  return isAddressEqual(getAddress(left), getAddress(right));
}

const executeSingleAbi = [executeAbi[0]] as const;
const executeBatchWithValueAbi = [executeAbi[1]] as const;
const executeBatchAbi = [executeAbi[2]] as const;

function asCalls(
  dest: readonly Address[],
  values: readonly bigint[],
  funcs: readonly Hex[],
): InnerCall[] | undefined {
  if (dest.length !== values.length || dest.length !== funcs.length) return undefined;
  if (dest.length === 0 || dest.length > MAX_BATCH_CALLS) return undefined;
  return dest.map((to, index) => ({
    to,
    value: values[index] ?? BigInt(0),
    data: funcs[index] ?? "0x",
  }));
}

export function accountCallsFromCallData(callData: Hex): InnerCall[] | undefined {
  try {
    const decoded = decodeFunctionData({ abi: executeSingleAbi, data: callData });
    const [to, value, data] = decoded.args;
    return [{ to, value, data }];
  } catch {
    // try the batch forms below
  }

  try {
    const decoded = decodeFunctionData({
      abi: executeBatchWithValueAbi,
      data: callData,
    });
    const [dest, values, funcs] = decoded.args;
    return asCalls(dest, values, funcs);
  } catch {
    // try the value-free batch form
  }

  try {
    const decoded = decodeFunctionData({ abi: executeBatchAbi, data: callData });
    const [dest, funcs] = decoded.args;
    return asCalls(
      dest,
      dest.map(() => BigInt(0)),
      funcs,
    );
  } catch {
    return undefined;
  }
}

export type UserOperationShape = {
  sender?: string;
  callData?: string;
  factory?: string;
  factoryData?: string;
  callGasLimit?: string;
  verificationGasLimit?: string;
  preVerificationGas?: string;
  paymaster?: string;
  paymasterVerificationGasLimit?: string;
  paymasterPostOpGasLimit?: string;
  maxPriorityFeePerGas?: string;
  maxFeePerGas?: string;
};

/** Names of the badges functions a Light Account execute call reaches. */
export function badgesFunctionNames(callData: Hex, chainId: number): string[] {
  const calls = accountCallsFromCallData(callData) ?? [];
  return calls.flatMap((call) => {
    const name = sponsoredBadgesFunctionName({
      chainId,
      to: call.to,
      data: call.data,
    });
    return name ? [name] : [];
  });
}

export function userOperationHasFactory(userOp: UserOperationShape) {
  const factory = userOp.factory;
  return !!factory && factory !== "0x" && factory !== "0x0";
}

/**
 * A sponsored UserOp may only execute allowlisted badges calls.
 * The first deployment must come from the Light Account factory at salt 0,
 * and the sender must be that owner's canonical address.
 */
export function userOperationIsSponsored(
  userOp: UserOperationShape,
  chainId: number,
  options?: { mintBadgeIds?: readonly bigint[] },
): { ok: true } | { ok: false; reason: string } {
  if (!supportedSponsorshipChainId(chainId)) {
    return { ok: false, reason: "Sponsorship is only enabled on Ethereum and Sepolia" };
  }
  if (!userOp.callData || !userOp.callData.startsWith("0x")) {
    return { ok: false, reason: "User operation is missing call data" };
  }

  const calls = accountCallsFromCallData(userOp.callData as Hex);
  if (!calls) {
    return { ok: false, reason: "User operation is not a Light Account execute call" };
  }

  const mintBadgeIds = options?.mintBadgeIds ?? SPONSORED_MINT_BADGE_IDS;
  const allowed = calls.every((call) =>
    isSponsoredCall(
      { chainId, to: call.to, value: call.value, data: call.data },
      { mintBadgeIds },
    ),
  );
  if (!allowed) {
    return { ok: false, reason: "User operation is outside the sponsorship allowlist" };
  }

  return canonicalFactory(userOp);
}

/**
 * The bundler may relay any badges or community-registry call from the
 * canonical Light Account. Society pays gas only for the sponsorship allowlist.
 */
export function userOperationMayRelay(
  userOp: UserOperationShape,
  chainId: number,
): { ok: true } | { ok: false; reason: string } {
  if (!supportedSponsorshipChainId(chainId)) {
    return { ok: false, reason: "Smart accounts are only enabled on Ethereum and Sepolia" };
  }
  if (!userOp.callData || !userOp.callData.startsWith("0x")) {
    return { ok: false, reason: "User operation is missing call data" };
  }
  const calls = accountCallsFromCallData(userOp.callData as Hex);
  if (!calls) {
    return { ok: false, reason: "User operation is not a Light Account execute call" };
  }
  const allowed = calls.every(
    (call) => call.value === BigInt(0) && relayTarget(chainId, call.to),
  );
  if (!allowed) {
    return { ok: false, reason: "User operation target is not an Outpost contract" };
  }
  return canonicalFactory(userOp);
}

function canonicalFactory(
  userOp: UserOperationShape,
): { ok: true } | { ok: false; reason: string } {
  const factory = userOp.factory;
  // No factory: the proxy checks the deployed sender on-chain (pimlico-proxy).
  if (!factory || !userOperationHasFactory(userOp)) return { ok: true };

  if (!isAddress(factory) || !sameAddress(factory, LIGHT_ACCOUNT_FACTORY)) {
    return { ok: false, reason: "User operation deploys an unsupported account" };
  }
  if (!userOp.factoryData || !userOp.sender || !isAddress(userOp.sender)) {
    return { ok: false, reason: "User operation deployment is incomplete" };
  }

  try {
    const decoded = decodeFunctionData({
      abi: createAccountAbi,
      data: userOp.factoryData as Hex,
    });
    const [owner, salt] = decoded.args;
    if (salt !== LIGHT_ACCOUNT_SALT) {
      return { ok: false, reason: "User operation uses a non-canonical account salt" };
    }
    const expected = lightAccountAddress(owner, salt);
    if (!sameAddress(userOp.sender, expected)) {
      return { ok: false, reason: "User operation sender does not match the owner" };
    }
  } catch {
    return { ok: false, reason: "User operation factory data is not createAccount" };
  }

  return { ok: true };
}

export function encodeCreateProfile(metadataUri: string): Hex {
  return encodeFunctionData({
    abi: SPONSORED_BADGES_ABI,
    functionName: "createProfile",
    args: [metadataUri],
  });
}

export function encodeExecute(call: InnerCall): Hex {
  return encodeFunctionData({
    abi: executeAbi,
    functionName: "execute",
    args: [call.to, call.value, call.data],
  });
}

/** executeBatch(address[],uint256[],bytes[]) on Light Account v2. */
export function encodeExecuteBatch(calls: readonly InnerCall[]): Hex {
  return encodeFunctionData({
    abi: executeBatchWithValueAbi,
    functionName: "executeBatch",
    args: [
      calls.map((call) => call.to),
      calls.map((call) => call.value),
      calls.map((call) => call.data),
    ],
  });
}

/** LightAccountFactory.createAccount(owner, salt). Returns the account if it already exists. */
export function encodeCreateAccount(
  owner: Address,
  salt: bigint = LIGHT_ACCOUNT_SALT,
): Hex {
  return encodeFunctionData({
    abi: createAccountAbi,
    functionName: "createAccount",
    args: [getAddress(owner), salt],
  });
}
