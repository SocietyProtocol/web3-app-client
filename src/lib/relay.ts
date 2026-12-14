import "server-only";

import {
  type Address,
  type Hex,
  type LocalAccount,
  type PublicClient,
  encodeFunctionData,
  getAddress,
  isAddress,
  isAddressEqual,
  isHex,
  recoverTypedDataAddress,
  zeroAddress,
} from "viem";
import { mainnet, sepolia } from "wagmi/chains";
import { SocietyProtocolBadgesABI } from "@/abis/SocietyProtocolBadges";
import { PERSISTED_GRAPH_DOCUMENTS } from "@/lib/persisted-graphql.generated";
import {
  type RelayLimitStore,
  getRelayLimitStore,
} from "@/lib/relay-limits";
import {
  type RebroadcastOptions,
  createRelayPublicClient,
  sendRelayedTransaction,
} from "@/lib/relay-sender";
import {
  getRelaySigner,
  isRelaySignerConfigured,
} from "@/lib/relay-signer";
import {
  type RelayAction,
  type RelayDryRunResponse,
  type RelayErrorBody,
  type RelayHealthResponse,
  type RelaySubmitResponse,
  buildAcceptInviteTypedData,
  buildCreateProfileTypedData,
  buildInviteTypedData,
  buildUpdateProfileURITypedData,
} from "@/lib/relay-typed-data";
import { getGraphGatewayEnv } from "@/lib/server-env";
import {
  badgesAddress,
  feeWithinSponsorshipCaps,
  profileMetadataUriAllowed,
  supportedSponsorshipChainId,
} from "@/lib/sponsorship-policy";
import { parseErrorMessage, withDecodedRevert } from "@/utils/errors";

/**
 * Mirrors `expectedNetwork.id` from `@/lib/wagmi` without importing client-only
 * RainbowKit / browser env checks into the Node.js server route.
 */
export function defaultRelayChainId(
  env: Record<string, string | undefined> = process.env,
): number {
  return env.NEXT_PUBLIC_ENVIRONMENT === "production" ? mainnet.id : sepolia.id;
}

export const RELAY_MAX_BODY_BYTES = 256 * 1024;
export const RELAY_EOA_MAX_DEADLINE_SECONDS = 10 * 60; // 10 minutes
export const RELAY_CONTRACT_MAX_DEADLINE_SECONDS = 72 * 60 * 60; // 72 hours
export const DEFAULT_LOW_BALANCE_WEI = BigInt("5000000000000000"); // 0.005 ETH
export const DEFAULT_INVITER_MIN_AGE_DAYS = 7;

const MAX_SIGNATURE_HEX_LENGTH = 2 + 4096 * 2;
const ERC6492_MAGIC_SUFFIX =
  "6492649264926492649264926492649264926492649264926492649264926492";
const EIP7702_PREFIX = "0xef0100";
const EIP7702_CODE_HEX_LENGTH = 2 + 23 * 2; // 0xef0100 + 20-byte address
const SUBGRAPH_TIMEOUT_MS = 10_000;

const DEFAULT_GAS_CAPS: Record<RelayAction, bigint> = {
  createProfile: BigInt(400_000),
  updateProfileURI: BigInt(150_000),
  acceptInvite: BigInt(250_000),
};

const GAS_CAP_ENV_KEYS: Record<RelayAction, string> = {
  createProfile: "RELAY_MAX_GAS_CREATE_PROFILE",
  updateProfileURI: "RELAY_MAX_GAS_UPDATE_PROFILE",
  acceptInvite: "RELAY_MAX_GAS_ACCEPT_INVITE",
};

const MAX_UINT256 = (BigInt(1) << BigInt(256)) - BigInt(1);

export type RelayFailure = {
  ok: false;
  status: number;
  body: RelayErrorBody;
  headers?: Record<string, string>;
};

export type RelayResult<T> =
  | { ok: true; status: 200; body: T }
  | RelayFailure;

export type RelayPublicClient = Pick<
  PublicClient,
  | "getCode"
  | "readContract"
  | "verifyTypedData"
  | "call"
  | "estimateGas"
  | "estimateFeesPerGas"
  | "getBalance"
  | "getTransactionCount"
  | "sendRawTransaction"
  | "getTransactionReceipt"
>;

export type RelayDeps = {
  chainId?: number;
  env?: Record<string, string | undefined>;
  nowMs?: () => number;
  getSigner?: () => Promise<LocalAccount>;
  isSignerConfigured?: () => boolean;
  getPublicClient?: (chainId: number) => RelayPublicClient;
  limitStore?: RelayLimitStore;
  fetchInviterCreatedAt?: (
    badgeId: bigint,
  ) => Promise<number | null>;
  rebroadcast?: RebroadcastOptions;
};

function fail(
  status: number,
  code: number,
  message: string,
  headers?: Record<string, string>,
): RelayFailure {
  return {
    ok: false,
    status,
    body: { error: { code, message } },
    ...(headers ? { headers } : {}),
  };
}

export function isSponsorshipEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.SPONSORSHIP_ENABLED === "true";
}

export function isInviteRequired(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.RELAY_REQUIRE_INVITE !== "false";
}

function readBigIntEnv(
  raw: string | undefined,
  fallback: bigint,
  { min = BigInt(0) } = {},
): bigint {
  if (!raw || !raw.trim()) return fallback;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return fallback;
  const value = BigInt(trimmed);
  return value >= min ? value : fallback;
}

function readNonNegativeIntEnv(
  raw: string | undefined,
  fallback: number,
): number {
  if (!raw || !raw.trim()) return fallback;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return fallback;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : fallback;
}

export function actionGasCap(
  action: RelayAction,
  env: Record<string, string | undefined> = process.env,
): bigint {
  return readBigIntEnv(env[GAS_CAP_ENV_KEYS[action]], DEFAULT_GAS_CAPS[action], {
    min: BigInt(21_000),
  });
}

export function hasErc6492MagicSuffix(signature: Hex): boolean {
  return signature.toLowerCase().endsWith(ERC6492_MAGIC_SUFFIX);
}

/**
 * Distinguishes a deployed smart contract wallet (e.g. Safe) from an EOA or an
 * EIP-7702 delegated EOA (`0xef0100 || 20-byte delegate`).
 */
export function isDeployedSmartContractCode(code: Hex | undefined): boolean {
  if (!code || code === "0x") return false;
  const lower = code.toLowerCase();
  if (
    lower.length === EIP7702_CODE_HEX_LENGTH &&
    lower.startsWith(EIP7702_PREFIX)
  ) {
    return false;
  }
  return lower.length > 2;
}

function parseUint256(value: unknown): bigint | undefined {
  if (typeof value === "bigint") {
    return value >= BigInt(0) && value <= MAX_UINT256 ? value : undefined;
  }
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) return undefined;
    return BigInt(value);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return undefined;
    try {
      const parsed = BigInt(trimmed);
      return parsed >= BigInt(0) && parsed <= MAX_UINT256 ? parsed : undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function parseNonZeroAddress(value: unknown): Address | undefined {
  if (typeof value !== "string" || !isAddress(value, { strict: false })) {
    return undefined;
  }
  const normalized = getAddress(value);
  if (isAddressEqual(normalized, zeroAddress)) return undefined;
  return normalized;
}

function parseSignatureHex(value: unknown): Hex | undefined {
  if (
    typeof value !== "string" ||
    !isHex(value) ||
    value.length < 4 ||
    value.length > MAX_SIGNATURE_HEX_LENGTH ||
    value.length % 2 !== 0
  ) {
    return undefined;
  }
  return value;
}

type ParsedInvite = {
  inviter: Address;
  inviteNonce: bigint;
  inviteExpiry: bigint;
  inviterSig: Hex;
};

type ParsedRelayAction =
  | {
      action: "createProfile";
      signer: Address;
      metadataURI: string;
      invite?: ParsedInvite;
    }
  | {
      action: "updateProfileURI";
      signer: Address;
      id: bigint;
      newUri: string;
    }
  | {
      action: "acceptInvite";
      signer: Address;
      inviter: Address;
      inviteNonce: bigint;
      inviteExpiry: bigint;
      inviterSig: Hex;
    };

function parseInviteObject(
  raw: unknown,
): { ok: true; invite: ParsedInvite } | { ok: false; message: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, message: "Invalid invite object" };
  }
  const record = raw as Record<string, unknown>;
  const inviter = parseNonZeroAddress(record.inviter);
  if (!inviter) return { ok: false, message: "Invalid inviter address" };
  const inviteNonce = parseUint256(record.inviteNonce);
  if (inviteNonce === undefined) {
    return { ok: false, message: "Invalid invite nonce" };
  }
  const inviteExpiry = parseUint256(record.inviteExpiry);
  if (inviteExpiry === undefined) {
    return { ok: false, message: "Invalid invite expiry" };
  }
  const inviterSig = parseSignatureHex(record.inviterSig);
  if (!inviterSig) {
    return { ok: false, message: "Invalid inviter signature format" };
  }
  return {
    ok: true,
    invite: { inviter, inviteNonce, inviteExpiry, inviterSig },
  };
}

function parseRelayBody(
  raw: unknown,
  expectedChainId: number,
  dryRun: boolean,
):
  | {
      ok: true;
      parsed: ParsedRelayAction;
      deadline?: bigint;
      signature?: Hex;
    }
  | RelayFailure {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return fail(400, -32600, "Request body must be a JSON object");
  }
  const body = raw as Record<string, unknown>;

  // Server builds calldata targeting badges[expectedNetwork.id] exclusively.
  if ("to" in body || "data" in body) {
    return fail(400, -32600, "Direct target or calldata is not allowed");
  }

  if (body.chainId !== undefined) {
    if (
      typeof body.chainId !== "number" ||
      !Number.isInteger(body.chainId) ||
      body.chainId !== expectedChainId
    ) {
      return fail(
        400,
        -32602,
        `Relay only serves chainId ${expectedChainId}`,
      );
    }
  }

  const action = body.action;
  if (
    action !== "createProfile" &&
    action !== "updateProfileURI" &&
    action !== "acceptInvite"
  ) {
    return fail(400, -32601, "Unsupported relay action");
  }

  if (!body.args || typeof body.args !== "object" || Array.isArray(body.args)) {
    return fail(400, -32602, "Missing or invalid args");
  }
  const args = body.args as Record<string, unknown>;

  let parsed: ParsedRelayAction;
  if (action === "createProfile") {
    const user = parseNonZeroAddress(args.user);
    if (!user) return fail(400, -32602, "Invalid user address");
    if (typeof args.metadataURI !== "string") {
      return fail(400, -32602, "Invalid metadataURI");
    }
    if (!profileMetadataUriAllowed(args.metadataURI)) {
      return fail(403, -32000, "Profile metadata URI is not allowed");
    }

    let invite: ParsedInvite | undefined;
    if (body.invite !== undefined && body.invite !== null) {
      const parsedInvite = parseInviteObject(body.invite);
      if (!parsedInvite.ok) {
        return fail(400, -32602, parsedInvite.message);
      }
      invite = parsedInvite.invite;
    }

    parsed = {
      action: "createProfile",
      signer: user,
      metadataURI: args.metadataURI,
      invite,
    };
  } else if (action === "updateProfileURI") {
    const user = parseNonZeroAddress(args.user);
    if (!user) return fail(400, -32602, "Invalid user address");
    const id = parseUint256(args.id);
    if (id === undefined || id === BigInt(0)) {
      return fail(400, -32602, "Invalid profile badge id");
    }
    if (typeof args.newUri !== "string") {
      return fail(400, -32602, "Invalid newUri");
    }
    if (!profileMetadataUriAllowed(args.newUri)) {
      return fail(403, -32000, "Profile metadata URI is not allowed");
    }
    parsed = {
      action: "updateProfileURI",
      signer: user,
      id,
      newUri: args.newUri,
    };
  } else {
    const invitee = parseNonZeroAddress(args.invitee);
    if (!invitee) return fail(400, -32602, "Invalid invitee address");
    const inviter = parseNonZeroAddress(args.inviter);
    if (!inviter) return fail(400, -32602, "Invalid inviter address");
    if (isAddressEqual(invitee, inviter)) {
      return fail(403, -32000, "Cannot invite yourself");
    }
    const inviteNonce = parseUint256(args.inviteNonce);
    if (inviteNonce === undefined) {
      return fail(400, -32602, "Invalid inviteNonce");
    }
    const inviteExpiry = parseUint256(args.inviteExpiry);
    if (inviteExpiry === undefined) {
      return fail(400, -32602, "Invalid inviteExpiry");
    }
    const inviterSig = parseSignatureHex(args.inviterSig);
    if (!inviterSig) {
      return fail(400, -32602, "Invalid inviterSig");
    }
    parsed = {
      action: "acceptInvite",
      signer: invitee,
      inviter,
      inviteNonce,
      inviteExpiry,
      inviterSig,
    };
  }

  if (dryRun) {
    return { ok: true, parsed };
  }

  const deadline = parseUint256(body.deadline);
  if (deadline === undefined) {
    return fail(400, -32602, "Missing or invalid deadline");
  }
  const signature = parseSignatureHex(body.signature);
  if (!signature) {
    return fail(400, -32602, "Missing or invalid signature");
  }

  return { ok: true, parsed, deadline, signature };
}

/**
 * Mirrors SocietyProtocolBadges._isValidSig:
 * 1. Rejects ERC-6492 counterfactual signatures (not supported on-chain).
 * 2. Tries ECDSA recovery first (supports EOAs and EIP-7702 delegated EOAs).
 * 3. Falls back to ERC-1271 via publicClient.verifyTypedData when signer has
 *    deployed contract bytecode.
 */
async function verifyContractCompatibleTypedData(params: {
  publicClient: Pick<RelayPublicClient, "getCode" | "verifyTypedData">;
  signer: Address;
  signerCode?: Hex;
  typedData: Omit<Parameters<typeof recoverTypedDataAddress>[0], "signature">;
  signature: Hex;
}): Promise<boolean> {
  if (hasErc6492MagicSuffix(params.signature)) {
    return false;
  }

  // Step A: ECDSA recovery (matches ECDSA.tryRecover in _isValidSig)
  try {
    const recovered = await recoverTypedDataAddress({
      ...params.typedData,
      signature: params.signature,
    });
    if (isAddressEqual(recovered, params.signer)) {
      return true;
    }
  } catch {
    // Non-65-byte or non-ECDSA signature; try ERC-1271 below if deployed code.
  }

  // Step B: ERC-1271 only for deployed contracts
  const code =
    params.signerCode !== undefined
      ? params.signerCode
      : await params.publicClient.getCode({ address: params.signer });
  if (!code || code === "0x") {
    return false;
  }

  try {
    return await params.publicClient.verifyTypedData({
      address: params.signer,
      domain: params.typedData.domain,
      types: params.typedData.types,
      primaryType: params.typedData.primaryType,
      message: params.typedData.message,
      signature: params.signature,
    } as Parameters<PublicClient["verifyTypedData"]>[0]);
  } catch {
    return false;
  }
}

/**
 * Queries the approved persisted `Badge($id: ID!)` document via the server
 * GraphQL query gateway to read `badge.createdAt` (Unix seconds) for an
 * inviter's profile badge.
 */
export async function defaultFetchInviterCreatedAt(
  profileBadgeId: bigint,
): Promise<number | null> {
  const query = PERSISTED_GRAPH_DOCUMENTS.get("Badge");
  if (!query) {
    throw new Error("Persisted Badge GraphQL document is missing");
  }
  const gateway = getGraphGatewayEnv();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SUBGRAPH_TIMEOUT_MS);

  try {
    const response = await fetch(gateway.graphQueryGatewayUrl, {
      method: "POST",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${gateway.graphQueryGatewayToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        operationName: "Badge",
        query,
        variables: { id: profileBadgeId.toString() },
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Graph gateway returned HTTP ${response.status}`);
    }
    const json = (await response.json()) as {
      data?: { badge?: { createdAt?: string | number | null } | null };
    };
    const raw = json?.data?.badge?.createdAt;
    if (raw === null || raw === undefined) return null;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) return null;
    return Math.floor(parsed);
  } finally {
    clearTimeout(timeout);
  }
}

async function verifyInviteEligibility(params: {
  publicClient: RelayPublicClient;
  chainId: number;
  badgesAddr: Address;
  invitee: Address;
  invite: ParsedInvite;
  nowSeconds: bigint;
  requireInviterProfile: boolean;
  inviterMinAgeDays: number;
  fetchInviterCreatedAt: (badgeId: bigint) => Promise<number | null>;
}): Promise<{ ok: true } | RelayFailure> {
  const {
    publicClient,
    chainId,
    badgesAddr,
    invitee,
    invite,
    nowSeconds,
    requireInviterProfile,
    inviterMinAgeDays,
    fetchInviterCreatedAt,
  } = params;

  if (isAddressEqual(invite.inviter, invitee)) {
    return fail(403, -32000, "Cannot invite yourself");
  }
  if (invite.inviteExpiry <= nowSeconds) {
    return fail(403, -32000, "Invitation signature has expired");
  }
  if (hasErc6492MagicSuffix(invite.inviterSig)) {
    return fail(
      403,
      -32000,
      "Counterfactual smart wallet invite signatures are not supported",
    );
  }

  const [inviterHasInvited, inviteeHasInvited, nonceUsed, inviterProfileId] =
    await Promise.all([
      publicClient.readContract({
        address: badgesAddr,
        abi: SocietyProtocolBadgesABI,
        functionName: "hasInvited",
        args: [invite.inviter, invitee],
      }) as Promise<boolean>,
      publicClient.readContract({
        address: badgesAddr,
        abi: SocietyProtocolBadgesABI,
        functionName: "hasInvited",
        args: [invitee, invite.inviter],
      }) as Promise<boolean>,
      publicClient.readContract({
        address: badgesAddr,
        abi: SocietyProtocolBadgesABI,
        functionName: "usedNonces",
        args: [invite.inviter, invite.inviteNonce],
      }) as Promise<boolean>,
      requireInviterProfile
        ? (publicClient.readContract({
            address: badgesAddr,
            abi: SocietyProtocolBadgesABI,
            functionName: "profileBadgeId",
            args: [invite.inviter],
          }) as Promise<bigint>)
        : Promise.resolve(BigInt(0)),
    ]);

  if (inviterHasInvited) {
    return fail(403, -32000, "Invitation has already been accepted");
  }
  if (inviteeHasInvited) {
    return fail(403, -32000, "Circular invitation is not allowed");
  }
  if (nonceUsed) {
    return fail(403, -32000, "Invitation has already been used");
  }

  if (requireInviterProfile) {
    if (inviterProfileId === BigInt(0)) {
      return fail(
        403,
        -32000,
        "Inviter must hold an existing profile to sponsor onboarding",
      );
    }

    if (inviterMinAgeDays > 0) {
      let createdAt: number | null;
      try {
        createdAt = await fetchInviterCreatedAt(inviterProfileId);
      } catch {
        return fail(
          503,
          -32603,
          "Unable to verify inviter eligibility right now",
        );
      }
      const minAgeSeconds = BigInt(inviterMinAgeDays) * BigInt(86_400);
      if (
        createdAt === null ||
        nowSeconds < BigInt(createdAt) ||
        nowSeconds - BigInt(createdAt) < minAgeSeconds
      ) {
        return fail(
          403,
          -32000,
          `Inviter profile must be at least ${inviterMinAgeDays} days old`,
        );
      }
    }
  }

  const inviteTypedData = buildInviteTypedData({
    chainId,
    verifyingContract: badgesAddr,
    inviter: invite.inviter,
    invitee,
    nonce: invite.inviteNonce,
    expiry: invite.inviteExpiry,
  });

  const validInviterSig = await verifyContractCompatibleTypedData({
    publicClient,
    signer: invite.inviter,
    typedData: inviteTypedData,
    signature: invite.inviterSig,
  });

  if (!validInviterSig) {
    return fail(403, -32000, "Invalid invitation signature");
  }

  return { ok: true };
}

/**
 * Health check for GET /api/relay. Never exposes key material or credentials.
 */
export async function handleRelayHealth(
  deps: RelayDeps = {},
): Promise<RelayResult<RelayHealthResponse>> {
  const env = deps.env ?? process.env;
  const chainId = deps.chainId ?? defaultRelayChainId(env);

  if (!isSponsorshipEnabled(env)) {
    return {
      ok: true,
      status: 200,
      body: {
        enabled: false,
        chainId,
        address: null,
        balanceWei: null,
        lowBalance: false,
      },
    };
  }

  const configured = deps.isSignerConfigured
    ? deps.isSignerConfigured()
    : isRelaySignerConfigured();
  if (!configured) {
    return fail(503, -32603, "Sponsorship relayer is not configured");
  }

  try {
    const signer = await (deps.getSigner ? deps.getSigner() : getRelaySigner());
    const publicClient = deps.getPublicClient
      ? deps.getPublicClient(chainId)
      : createRelayPublicClient(chainId);
    const balance = await publicClient.getBalance({ address: signer.address });
    const lowThreshold = readBigIntEnv(
      env.RELAY_LOW_BALANCE_WEI,
      DEFAULT_LOW_BALANCE_WEI,
    );

    return {
      ok: true,
      status: 200,
      body: {
        enabled: true,
        chainId,
        address: signer.address,
        balanceWei: balance.toString(),
        lowBalance: balance < lowThreshold,
      },
    };
  } catch {
    return fail(503, -32603, "Sponsorship relayer is temporarily unavailable");
  }
}

/**
 * Runs the 7-step relayer pipeline for POST /api/relay (or steps 1–3 + fee/cap
 * readiness checks for POST /api/relay?dryRun=1).
 */
export async function handleRelayPost(params: {
  body: unknown;
  dryRun: boolean;
  ip: string;
  deps?: RelayDeps;
}): Promise<RelayResult<RelayDryRunResponse | RelaySubmitResponse>> {
  const { body, dryRun, ip, deps = {} } = params;
  const env = deps.env ?? process.env;
  const chainId = deps.chainId ?? defaultRelayChainId(env);
  const nowMs = deps.nowMs ?? Date.now;
  const limitStore = deps.limitStore ?? getRelayLimitStore();
  const fetchInviterCreatedAt =
    deps.fetchInviterCreatedAt ?? defaultFetchInviterCreatedAt;

  // Step 1: Envelope & kill switch
  if (!isSponsorshipEnabled(env)) {
    return fail(503, -32603, "Sponsorship is not enabled");
  }

  if (!supportedSponsorshipChainId(chainId)) {
    return fail(503, -32603, "Sponsorship is not supported on this network");
  }

  const badgesAddr = badgesAddress(chainId);
  if (!badgesAddr) {
    return fail(503, -32603, "Badges contract is not configured");
  }

  const configured = deps.isSignerConfigured
    ? deps.isSignerConfigured()
    : isRelaySignerConfigured();
  if (!configured) {
    return fail(503, -32603, "Sponsorship is not configured");
  }

  // Step 2: Pure validation
  const parsedBody = parseRelayBody(body, chainId, dryRun);
  if (!parsedBody.ok) return parsedBody;
  const { parsed, deadline, signature } = parsedBody;

  // Reject ERC-6492 counterfactual signatures early (before state/RPC work)
  if (signature && hasErc6492MagicSuffix(signature)) {
    return fail(
      403,
      -32000,
      "Counterfactual smart wallet signatures (ERC-6492) are not supported for sponsorship",
    );
  }

  const publicClient = deps.getPublicClient
    ? deps.getPublicClient(chainId)
    : createRelayPublicClient(chainId);

  let relayerAccount: LocalAccount;
  try {
    relayerAccount = await (deps.getSigner
      ? deps.getSigner()
      : getRelaySigner());
  } catch {
    return fail(503, -32603, "Sponsorship relayer is unavailable");
  }

  // Check signer code to distinguish EOA (10m deadline) vs deployed contract (72h deadline)
  let signerCode: Hex | undefined;
  try {
    signerCode = await publicClient.getCode({ address: parsed.signer });
  } catch {
    return fail(503, -32603, "Unable to reach blockchain RPC");
  }

  const isContractSigner = isDeployedSmartContractCode(signerCode);
  const deadlineMaxSeconds = isContractSigner
    ? RELAY_CONTRACT_MAX_DEADLINE_SECONDS
    : RELAY_EOA_MAX_DEADLINE_SECONDS;

  const currentMs = nowMs();
  const nowSeconds = BigInt(Math.floor(currentMs / 1000));

  if (!dryRun && deadline !== undefined) {
    if (deadline <= nowSeconds) {
      return fail(400, -32602, "Signature deadline has expired");
    }
    if (deadline > nowSeconds + BigInt(deadlineMaxSeconds)) {
      return fail(
        400,
        -32602,
        `Signature deadline exceeds maximum window of ${deadlineMaxSeconds} seconds`,
      );
    }
  }

  // Step 3: On-chain state & eligibility
  let nonce: bigint;
  try {
    nonce = (await publicClient.readContract({
      address: badgesAddr,
      abi: SocietyProtocolBadgesABI,
      functionName: "nonces",
      args: [parsed.signer],
    })) as bigint;
  } catch {
    return fail(
      503,
      -32603,
      "Relayed sponsorship is not active on this network",
    );
  }

  let inviterForLimits: Address | undefined;

  try {
    if (parsed.action === "createProfile") {
      const existingProfileId = (await publicClient.readContract({
        address: badgesAddr,
        abi: SocietyProtocolBadgesABI,
        functionName: "profileBadgeId",
        args: [parsed.signer],
      })) as bigint;

      if (existingProfileId !== BigInt(0)) {
        return fail(403, -32000, "Profile already exists");
      }

      const requireInvite = isInviteRequired(env);
      if (requireInvite && !parsed.invite) {
        return fail(
          403,
          -32000,
          "A valid referral code is required for sponsored profile creation",
        );
      }

      if (parsed.invite) {
        const inviterMinAgeDays = readNonNegativeIntEnv(
          env.RELAY_INVITER_MIN_AGE_DAYS,
          DEFAULT_INVITER_MIN_AGE_DAYS,
        );
        const inviteCheck = await verifyInviteEligibility({
          publicClient,
          chainId,
          badgesAddr,
          invitee: parsed.signer,
          invite: parsed.invite,
          nowSeconds,
          requireInviterProfile: requireInvite,
          inviterMinAgeDays: requireInvite ? inviterMinAgeDays : 0,
          fetchInviterCreatedAt,
        });
        if (!inviteCheck.ok) return inviteCheck;
        inviterForLimits = parsed.invite.inviter;
      }
    } else if (parsed.action === "updateProfileURI") {
      const existingProfileId = (await publicClient.readContract({
        address: badgesAddr,
        abi: SocietyProtocolBadgesABI,
        functionName: "profileBadgeId",
        args: [parsed.signer],
      })) as bigint;

      if (
        existingProfileId === BigInt(0) ||
        existingProfileId !== parsed.id
      ) {
        return fail(403, -32000, "Not the owner of this profile badge");
      }
    } else {
      const inviteCheck = await verifyInviteEligibility({
        publicClient,
        chainId,
        badgesAddr,
        invitee: parsed.signer,
        invite: {
          inviter: parsed.inviter,
          inviteNonce: parsed.inviteNonce,
          inviteExpiry: parsed.inviteExpiry,
          inviterSig: parsed.inviterSig,
        },
        nowSeconds,
        requireInviterProfile: false,
        inviterMinAgeDays: 0,
        fetchInviterCreatedAt,
      });
      if (!inviteCheck.ok) return inviteCheck;
    }
  } catch {
    return fail(503, -32603, "Unable to verify on-chain eligibility right now");
  }

  const gasCap = actionGasCap(parsed.action, env);

  // Dry-run stops after step 3 + read-only limit, fee-cap, budget, and balance checks
  if (dryRun) {
    const limitCheck = limitStore.checkActionLimits({
      action: parsed.action,
      ip,
      user: parsed.signer,
      inviter: inviterForLimits,
      now: currentMs,
    });
    if (!limitCheck.ok) {
      return fail(limitCheck.status, limitCheck.code, limitCheck.message, {
        "retry-after": String(limitCheck.retryAfterSeconds),
      });
    }

    let maxFeePerGas: bigint;
    let maxPriorityFeePerGas: bigint;
    let relayerBalance: bigint;
    try {
      const [fees, balance] = await Promise.all([
        publicClient.estimateFeesPerGas(),
        publicClient.getBalance({ address: relayerAccount.address }),
      ]);
      maxFeePerGas = fees.maxFeePerGas ?? BigInt(0);
      maxPriorityFeePerGas = fees.maxPriorityFeePerGas ?? BigInt(0);
      relayerBalance = balance;
    } catch {
      return fail(503, -32603, "Unable to estimate network fees right now");
    }

    const feeCheck = feeWithinSponsorshipCaps(
      { maxFeePerGas, maxPriorityFeePerGas },
      chainId,
    );
    if (!feeCheck.ok) {
      return fail(503, -32603, feeCheck.reason);
    }

    const dryRunEstimateWei =
      maxFeePerGas > BigInt(0) ? gasCap * maxFeePerGas : BigInt(1);
    const budgetCheck = limitStore.checkDailyBudget(
      dryRunEstimateWei,
      currentMs,
    );
    if (!budgetCheck.ok) {
      return fail(budgetCheck.status, budgetCheck.code, budgetCheck.message, {
        "retry-after": String(budgetCheck.retryAfterSeconds),
      });
    }

    if (
      relayerBalance === BigInt(0) ||
      (maxFeePerGas > BigInt(0) && relayerBalance < gasCap * maxFeePerGas)
    ) {
      return fail(503, -32603, "Sponsorship relayer balance is too low");
    }

    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        chainId,
        nonce: nonce.toString(),
        deadlineMaxSeconds,
        isContractSigner,
      },
    };
  }

  // Step 4: Verify user's EIP-712 signature BEFORE spending any rate-limit allowance!
  if (deadline === undefined || !signature) {
    return fail(400, -32602, "Missing deadline or signature");
  }

  const typedData =
    parsed.action === "createProfile"
      ? buildCreateProfileTypedData({
          chainId,
          verifyingContract: badgesAddr,
          user: parsed.signer,
          metadataURI: parsed.metadataURI,
          nonce,
          deadline,
        })
      : parsed.action === "updateProfileURI"
        ? buildUpdateProfileURITypedData({
            chainId,
            verifyingContract: badgesAddr,
            user: parsed.signer,
            id: parsed.id,
            newUri: parsed.newUri,
            nonce,
            deadline,
          })
        : buildAcceptInviteTypedData({
            chainId,
            verifyingContract: badgesAddr,
            invitee: parsed.signer,
            inviter: parsed.inviter,
            inviteNonce: parsed.inviteNonce,
            inviteExpiry: parsed.inviteExpiry,
            nonce,
            deadline,
          });

  const validUserSig = await verifyContractCompatibleTypedData({
    publicClient,
    signer: parsed.signer,
    signerCode,
    typedData,
    signature,
  });

  if (!validUserSig) {
    return fail(403, -32000, "Invalid signature");
  }

  // Step 5: Spend rate-limit allowances ONLY AFTER signature passes
  const limitConsume = limitStore.consumeActionLimits({
    action: parsed.action,
    ip,
    user: parsed.signer,
    inviter: inviterForLimits,
    now: currentMs,
  });
  if (!limitConsume.ok) {
    return fail(
      limitConsume.status,
      limitConsume.code,
      limitConsume.message,
      { "retry-after": String(limitConsume.retryAfterSeconds) },
    );
  }

  // Step 6: Build calldata server-side, simulate with decoded revert, check gas cap & fee ceiling
  const withSigFunctionName =
    parsed.action === "createProfile"
      ? ("createProfileWithSig" as const)
      : parsed.action === "updateProfileURI"
        ? ("updateProfileURIWithSig" as const)
        : ("acceptInviteWithSig" as const);

  const withSigArgs =
    parsed.action === "createProfile"
      ? ([parsed.signer, parsed.metadataURI, deadline, signature] as const)
      : parsed.action === "updateProfileURI"
        ? ([
            parsed.signer,
            parsed.id,
            parsed.newUri,
            deadline,
            signature,
          ] as const)
        : ([
            parsed.signer,
            parsed.inviter,
            parsed.inviteNonce,
            parsed.inviteExpiry,
            parsed.inviterSig,
            deadline,
            signature,
          ] as const);

  const data = encodeFunctionData({
    abi: SocietyProtocolBadgesABI,
    functionName: withSigFunctionName,
    args: withSigArgs,
  });

  try {
    await publicClient.call({
      account: relayerAccount.address,
      to: badgesAddr,
      data,
    });
  } catch (error) {
    const decoded = withDecodedRevert(error, {
      abi: SocietyProtocolBadgesABI,
      functionName: withSigFunctionName,
      args: withSigArgs,
      address: badgesAddr,
    });
    const message = parseErrorMessage(decoded, "Transaction simulation reverted");
    return fail(400, -32000, message);
  }

  let gasEstimate: bigint;
  let maxFeePerGas: bigint;
  let maxPriorityFeePerGas: bigint;
  try {
    const [estimated, fees] = await Promise.all([
      publicClient.estimateGas({
        account: relayerAccount.address,
        to: badgesAddr,
        data,
      }),
      publicClient.estimateFeesPerGas(),
    ]);
    gasEstimate = estimated;
    maxFeePerGas = fees.maxFeePerGas ?? BigInt(0);
    maxPriorityFeePerGas = fees.maxPriorityFeePerGas ?? BigInt(0);
  } catch {
    limitConsume.release();
    return fail(503, -32603, "Unable to estimate gas or network fees");
  }

  if (gasEstimate > gasCap) {
    limitConsume.release();
    return fail(503, -32603, "Estimated gas exceeds sponsorship cap");
  }

  const feeCheck = feeWithinSponsorshipCaps(
    { maxFeePerGas, maxPriorityFeePerGas },
    chainId,
  );
  if (!feeCheck.ok) {
    limitConsume.release();
    return fail(503, -32603, feeCheck.reason);
  }

  // Add 20% gas headroom, clamped to the action gas cap
  const bufferedGas = (gasEstimate * BigInt(120)) / BigInt(100);
  const gasLimit = bufferedGas > gasCap ? gasCap : bufferedGas;
  const estimatedCostWei = gasLimit * maxFeePerGas;

  const budgetReserve = limitStore.reserveDailyBudget(
    estimatedCostWei,
    currentMs,
  );
  if (!budgetReserve.ok) {
    limitConsume.release();
    return fail(
      budgetReserve.status,
      budgetReserve.code,
      budgetReserve.message,
      { "retry-after": String(budgetReserve.retryAfterSeconds) },
    );
  }

  // Step 7: Send with process-wide nonce mutex + rebroadcast watcher
  try {
    const { hash } = await sendRelayedTransaction({
      chainId,
      account: relayerAccount,
      publicClient,
      to: badgesAddr,
      data,
      gas: gasLimit,
      maxFeePerGas,
      maxPriorityFeePerGas,
      rebroadcast: deps.rebroadcast,
    });

    return {
      ok: true,
      status: 200,
      body: { hash },
    };
  } catch {
    budgetReserve.release();
    limitConsume.release();
    return fail(503, -32603, "Failed to broadcast sponsored transaction");
  }
}
