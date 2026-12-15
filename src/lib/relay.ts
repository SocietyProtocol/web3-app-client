import "server-only";

import {
  type Address,
  type Hex,
  type LocalAccount,
  type PublicClient,
  decodeFunctionResult,
  encodeFunctionData,
  getAddress,
  hashTypedData,
  isAddress,
  isAddressEqual,
  isHex,
  recoverTypedDataAddress,
  zeroAddress,
} from "viem";
import { mainnet, sepolia } from "wagmi/chains";
import { SocietyProtocolBadgesABI } from "@/abis/SocietyProtocolBadges";
import {
  EIP1271_MAGIC,
  isValidSignatureAbi,
} from "@/lib/contract-signature";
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
export const RELAY_MIN_DEADLINE_MARGIN_SECONDS = 15;
export const RELAY_EOA_MAX_DEADLINE_SECONDS = 10 * 60; // 10 minutes
export const RELAY_CONTRACT_MAX_DEADLINE_SECONDS = 72 * 60 * 60; // 72 hours
export const DEFAULT_LOW_BALANCE_WEI = BigInt("5000000000000000"); // 0.005 ETH
export const DEFAULT_INVITER_MIN_AGE_DAYS = 7;
export const ERC1271_VERIFY_GAS_CAP = BigInt(100_000);
export const IN_FLIGHT_NONCE_TTL_MS = 60_000;

const MAX_SIGNATURE_HEX_LENGTH = 2 + 4096 * 2;
const MAX_IN_FLIGHT_ENTRIES = 10_000;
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

// Process-wide in-flight / recently-broadcast (chainId, signer, userNonce) guard
// to prevent concurrent same-nonce submissions from broadcasting reverting duplicates.
const inFlightUserNonces = new Map<string, number>();

function pruneInFlightUserNonces(now: number): void {
  for (const [key, expiresAt] of inFlightUserNonces) {
    if (expiresAt <= now) {
      inFlightUserNonces.delete(key);
    }
  }
}

function acquireInFlightUserNonce(
  chainId: number,
  signer: Address,
  userNonce: bigint,
  now: number,
): { ok: true; release: () => void } | { ok: false } {
  const key = `${chainId}:${signer.toLowerCase()}:${userNonce.toString()}`;
  const existing = inFlightUserNonces.get(key);
  if (existing !== undefined && existing > now) {
    return { ok: false };
  }
  if (inFlightUserNonces.size >= MAX_IN_FLIGHT_ENTRIES) {
    pruneInFlightUserNonces(now);
  }
  inFlightUserNonces.set(key, now + IN_FLIGHT_NONCE_TTL_MS);
  let released = false;
  return {
    ok: true,
    release: () => {
      if (released) return;
      released = true;
      inFlightUserNonces.delete(key);
    },
  };
}

export function resetInFlightUserNonces(): void {
  inFlightUserNonces.clear();
}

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
  fetchInviterCreatedAt?: (badgeId: bigint) => Promise<number | null>;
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
 * Pure local ECDSA typed-data check (zero RPC calls).
 */
async function matchesEcdsaTypedData(
  signer: Address,
  typedData: Omit<Parameters<typeof recoverTypedDataAddress>[0], "signature">,
  signature: Hex,
): Promise<boolean> {
  if (hasErc6492MagicSuffix(signature)) return false;
  try {
    const recovered = await recoverTypedDataAddress({
      ...typedData,
      signature,
    });
    return isAddressEqual(recovered, signer);
  } catch {
    return false;
  }
}

/**
 * Mirrors SocietyProtocolBadges._isValidSig 1-for-1:
 * 1. Rejects ERC-6492 counterfactual signatures (not supported on-chain).
 * 2. Tries ECDSA recovery first (supports EOAs and EIP-7702 delegated EOAs).
 * 3. Falls back to direct gas-capped ERC-1271 `isValidSignature(digest, sig)`
 *    on deployed contract bytecode (blocks ERC-8010 and unbounded-gas 1271).
 */
async function verifyContractCompatibleTypedData(params: {
  publicClient: Pick<RelayPublicClient, "getCode" | "call">;
  signer: Address;
  signerCode?: Hex;
  typedData: Omit<Parameters<typeof recoverTypedDataAddress>[0], "signature">;
  signature: Hex;
}): Promise<boolean> {
  if (hasErc6492MagicSuffix(params.signature)) {
    return false;
  }

  // Step A: ECDSA recovery (matches ECDSA.tryRecover in _isValidSig)
  if (
    await matchesEcdsaTypedData(
      params.signer,
      params.typedData,
      params.signature,
    )
  ) {
    return true;
  }

  // Step B: Direct gas-capped ERC-1271 call only on deployed contract code
  const code =
    params.signerCode !== undefined
      ? params.signerCode
      : await params.publicClient.getCode({ address: params.signer });
  if (!code || code === "0x") {
    return false;
  }

  try {
    const digest = hashTypedData(
      params.typedData as Parameters<typeof hashTypedData>[0],
    );
    const data = encodeFunctionData({
      abi: isValidSignatureAbi,
      functionName: "isValidSignature",
      args: [digest, params.signature],
    });
    const result = await params.publicClient.call({
      to: params.signer,
      data,
      gas: ERC1271_VERIFY_GAS_CAP,
    });
    if (!result.data || result.data === "0x") {
      return false;
    }
    const magic = decodeFunctionResult({
      abi: isValidSignatureAbi,
      functionName: "isValidSignature",
      data: result.data,
    });
    return magic.toLowerCase() === EIP1271_MAGIC;
  } catch {
    return false;
  }
}

/**
 * Queries the approved persisted `Badge($id: ID!)` document via the server
 * GraphQL query gateway to read `badge.createdAt` (Unix seconds) for an
 * inviter's profile badge. Throws on HTTP or GraphQL errors so callers fail
 * closed with 503.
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
      errors?: unknown[];
    };
    if (Array.isArray(json?.errors) && json.errors.length > 0) {
      throw new Error("Graph gateway returned GraphQL errors");
    }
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

  const inviteTypedData = buildInviteTypedData({
    chainId,
    verifyingContract: badgesAddr,
    inviter: invite.inviter,
    invitee,
    nonce: invite.inviteNonce,
    expiry: invite.inviteExpiry,
  });

  // Verify inviter signature BEFORE expensive on-chain / GraphQL eligibility reads.
  // EOAs pass purely locally with zero RPC calls; non-ECDSA requires deployed contract code.
  const validInviterSig = await verifyContractCompatibleTypedData({
    publicClient,
    signer: invite.inviter,
    typedData: inviteTypedData,
    signature: invite.inviterSig,
  });

  if (!validInviterSig) {
    return fail(403, -32000, "Invalid invitation signature");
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
        "Inviter must hold an existing profile for sponsored invitations",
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
    if (deadline < nowSeconds + BigInt(RELAY_MIN_DEADLINE_MARGIN_SECONDS)) {
      return fail(
        400,
        -32602,
        "Signature deadline has expired or is too close",
      );
    }
    if (deadline > nowSeconds + BigInt(deadlineMaxSeconds)) {
      return fail(
        400,
        -32602,
        `Signature deadline exceeds maximum window of ${deadlineMaxSeconds} seconds`,
      );
    }
  }

  // Read on-chain nonce (needed for both dryRun response and user signature digest)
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

  // For non-dryRun submits: verify user's EIP-712 signature BEFORE running
  // invite/subgraph eligibility RPC calls or spending any rate-limit allowance!
  if (!dryRun) {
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
  }

  // Step 3: On-chain state & eligibility
  const inviterMinAgeDays = readNonNegativeIntEnv(
    env.RELAY_INVITER_MIN_AGE_DAYS,
    DEFAULT_INVITER_MIN_AGE_DAYS,
  );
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
      // acceptInvite: invitee must already hold a profile, and inviter must satisfy
      // the same profile + age + daily-cap rules as invite-gated createProfile.
      const inviteeProfileId = (await publicClient.readContract({
        address: badgesAddr,
        abi: SocietyProtocolBadgesABI,
        functionName: "profileBadgeId",
        args: [parsed.signer],
      })) as bigint;

      if (inviteeProfileId === BigInt(0)) {
        return fail(
          403,
          -32000,
          "You must have a profile to accept a sponsored invitation",
        );
      }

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
        requireInviterProfile: true,
        inviterMinAgeDays,
        fetchInviterCreatedAt,
      });
      if (!inviteCheck.ok) return inviteCheck;
      inviterForLimits = parsed.inviter;
    }
  } catch {
    return fail(503, -32603, "Unable to verify on-chain eligibility right now");
  }

  const gasCap = actionGasCap(parsed.action, env);

  // Dry-run stops after eligibility + read-only limit, fee-cap, budget, and balance checks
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

  if (deadline === undefined || !signature) {
    return fail(400, -32602, "Missing deadline or signature");
  }

  // Step 5 (pre-simulation read-only check): fail fast with 429 before wasting
  // simulation RPC calls, WITHOUT consuming app-wide/inviter tokens yet.
  const preSimLimitCheck = limitStore.checkActionLimits({
    action: parsed.action,
    ip,
    user: parsed.signer,
    inviter: inviterForLimits,
    now: currentMs,
  });
  if (!preSimLimitCheck.ok) {
    return fail(
      preSimLimitCheck.status,
      preSimLimitCheck.code,
      preSimLimitCheck.message,
      { "retry-after": String(preSimLimitCheck.retryAfterSeconds) },
    );
  }

  // Acquire synchronous per-(chainId, signer, userNonce) in-flight lock to block
  // concurrent duplicate/same-nonce broadcasts.
  const inFlightLock = acquireInFlightUserNonce(
    chainId,
    parsed.signer,
    nonce,
    currentMs,
  );
  if (!inFlightLock.ok) {
    return fail(
      409,
      -32000,
      "A sponsored request with this nonce is already in flight",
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
    inFlightLock.release();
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
    inFlightLock.release();
    return fail(503, -32603, "Unable to estimate gas or network fees");
  }

  if (gasEstimate > gasCap) {
    inFlightLock.release();
    return fail(503, -32603, "Estimated gas exceeds sponsorship cap");
  }

  const feeCheck = feeWithinSponsorshipCaps(
    { maxFeePerGas, maxPriorityFeePerGas },
    chainId,
  );
  if (!feeCheck.ok) {
    inFlightLock.release();
    return fail(503, -32603, feeCheck.reason);
  }

  // Add 20% gas headroom, clamped to the action gas cap
  const bufferedGas = (gasEstimate * BigInt(120)) / BigInt(100);
  const gasLimit = bufferedGas > gasCap ? gasCap : bufferedGas;
  const estimatedCostWei = gasLimit * maxFeePerGas;

  // Consume action rate-limit allowances ONLY AFTER signature, simulation, gas cap,
  // and fee ceiling ALL pass (prevents zero-gas bucket exhaustion via reverting simulations).
  const limitConsume = limitStore.consumeActionLimits({
    action: parsed.action,
    ip,
    user: parsed.signer,
    inviter: inviterForLimits,
    now: currentMs,
  });
  if (!limitConsume.ok) {
    inFlightLock.release();
    return fail(
      limitConsume.status,
      limitConsume.code,
      limitConsume.message,
      { "retry-after": String(limitConsume.retryAfterSeconds) },
    );
  }

  const budgetReserve = limitStore.reserveDailyBudget(
    estimatedCostWei,
    currentMs,
  );
  if (!budgetReserve.ok) {
    limitConsume.release();
    inFlightLock.release();
    return fail(
      budgetReserve.status,
      budgetReserve.code,
      budgetReserve.message,
      { "retry-after": String(budgetReserve.retryAfterSeconds) },
    );
  }

  // Step 7: Send with process-wide nonce mutex + fee- and budget-capped rebroadcast watcher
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
      nowMs,
      rebroadcast: {
        ...deps.rebroadcast,
        reserveBumpBudget:
          deps.rebroadcast?.reserveBumpBudget ??
          ((extraWei) => {
            const extra = limitStore.reserveDailyBudget(extraWei);
            return extra.ok ? extra.release : null;
          }),
      },
    });

    return {
      ok: true,
      status: 200,
      body: { hash },
    };
  } catch {
    budgetReserve.release();
    limitConsume.release();
    inFlightLock.release();
    return fail(503, -32603, "Failed to broadcast sponsored transaction");
  }
}
