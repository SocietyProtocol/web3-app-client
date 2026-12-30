import "server-only";

import { randomBytes } from "crypto";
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
  isDefinitivePreBroadcastError,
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
  buildGasDripTypedData,
  buildInviteTypedData,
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
export const MAX_INVITE_EXPIRY_SECONDS = 7 * 86_400; // 7 days
export const DEFAULT_LOW_BALANCE_WEI = BigInt("5000000000000000"); // 0.005 ETH
export const DEFAULT_INVITER_MIN_AGE_DAYS = 7;
export const ERC1271_VERIFY_GAS_CAP = BigInt(100_000);
export const IN_FLIGHT_DRIP_TTL_MS = 60_000;
export const EOA_ETH_TRANSFER_GAS = BigInt(21_000);
export const MAX_CONTRACT_DRIP_GAS = BigInt(60_000);

const ACTION_GAS_HEADROOM_NUM = BigInt(125);
const ACTION_GAS_HEADROOM_DEN = BigInt(100);
const FEE_SURGE_BUFFER_NUM = BigInt(135);
const FEE_SURGE_BUFFER_DEN = BigInt(100);
const QUOTE_DRIP_TOLERANCE_NUM = BigInt(125);
const QUOTE_DRIP_TOLERANCE_DEN = BigInt(100);

const MAX_SIGNATURE_HEX_LENGTH = 2 + 4096 * 2;
const MAX_IN_FLIGHT_ENTRIES = 10_000;
const ERC6492_MAGIC_SUFFIX =
  "6492649264926492649264926492649264926492649264926492649264926492";
const EIP7702_PREFIX = "0xef0100";
const EIP7702_CODE_HEX_LENGTH = 2 + 23 * 2; // 0xef0100 + 20-byte address
const SUBGRAPH_TIMEOUT_MS = 10_000;

/** Fallback gas estimates used if RPC `estimateGas` rejects a 0-ETH `from` address. */
export const DEFAULT_ACTION_GAS: Record<RelayAction, bigint> = {
  createProfile: BigInt(360_000),
  acceptInvite: BigInt(180_000),
};

const DEFAULT_GAS_CAPS: Record<RelayAction, bigint> = {
  createProfile: BigInt(450_000),
  acceptInvite: BigInt(250_000),
};

const GAS_CAP_ENV_KEYS: Record<RelayAction, string> = {
  createProfile: "RELAY_MAX_GAS_CREATE_PROFILE",
  acceptInvite: "RELAY_MAX_GAS_ACCEPT_INVITE",
};

/** Hard single-drip ceilings per chain (overridable via RELAY_MAX_DRIP_WEI). */
export const DEFAULT_MAX_DRIP_WEI: Record<number, bigint> = {
  [mainnet.id]: BigInt("5000000000000000"), // 0.005 ETH
  [sepolia.id]: BigInt("50000000000000000"), // 0.05 ETH
};

const MAX_UINT256 = (BigInt(1) << BigInt(256)) - BigInt(1);

// Process-wide in-flight / recently-broadcast locks keyed by recipient and invite
// nonce to prevent concurrent or back-to-back double drips before the drip tx mines.
const inFlightDrips = new Map<string, number>();

function pruneInFlightDrips(now: number): void {
  for (const [key, expiresAt] of inFlightDrips) {
    if (expiresAt <= now) {
      inFlightDrips.delete(key);
    }
  }
}

function acquireInFlightLocks(
  keys: string[],
  now: number,
): { ok: true; release: () => void } | { ok: false } {
  for (const key of keys) {
    const existing = inFlightDrips.get(key);
    if (existing !== undefined && existing > now) {
      return { ok: false };
    }
  }
  if (inFlightDrips.size >= MAX_IN_FLIGHT_ENTRIES) {
    pruneInFlightDrips(now);
  }
  const expiresAt = now + IN_FLIGHT_DRIP_TTL_MS;
  for (const key of keys) {
    inFlightDrips.set(key, expiresAt);
  }
  let released = false;
  return {
    ok: true,
    release: () => {
      if (released) return;
      released = true;
      for (const key of keys) {
        inFlightDrips.delete(key);
      }
    },
  };
}

export function resetInFlightDrips(): void {
  inFlightDrips.clear();
}

export function randomClaimNonce(): bigint {
  return BigInt(`0x${randomBytes(16).toString("hex")}`);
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
  generateNonce?: () => bigint;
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
    min: EOA_ETH_TRANSFER_GAS,
  });
}

export function maxDripWeiForChain(
  chainId: number,
  env: Record<string, string | undefined> = process.env,
): bigint {
  const fallback =
    DEFAULT_MAX_DRIP_WEI[chainId] ?? DEFAULT_MAX_DRIP_WEI[mainnet.id];
  return readBigIntEnv(env.RELAY_MAX_DRIP_WEI, fallback, { min: BigInt(1) });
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
      maxDripWei?: bigint;
      nonce?: bigint;
      deadline?: bigint;
      signature?: Hex;
    }
  | RelayFailure {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return fail(400, -32600, "Request body must be a JSON object");
  }
  const body = raw as Record<string, unknown>;

  // Server computes exact ETH drip amount and target exclusively; raw tx fields are forbidden.
  if ("to" in body || "data" in body || "value" in body) {
    return fail(400, -32600, "Direct target, calldata, or value is not allowed");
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
  if (action !== "createProfile" && action !== "acceptInvite") {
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

  const maxDripWei = parseUint256(body.maxDripWei);
  if (maxDripWei === undefined || maxDripWei === BigInt(0)) {
    return fail(400, -32602, "Missing or invalid maxDripWei");
  }
  const nonce = parseUint256(body.nonce);
  if (nonce === undefined) {
    return fail(400, -32602, "Missing or invalid nonce");
  }
  const deadline = parseUint256(body.deadline);
  if (deadline === undefined) {
    return fail(400, -32602, "Missing or invalid deadline");
  }
  const signature = parseSignatureHex(body.signature);
  if (!signature) {
    return fail(400, -32602, "Missing or invalid signature");
  }

  return { ok: true, parsed, maxDripWei, nonce, deadline, signature };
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
 * Verifies EIP-712 typed data signatures safely:
 * 1. Rejects ERC-6492 counterfactual signatures.
 * 2. Tries local ECDSA recovery first (EOAs and EIP-7702 delegated EOAs).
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

  if (
    await matchesEcdsaTypedData(
      params.signer,
      params.typedData,
      params.signature,
    )
  ) {
    return true;
  }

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
 * Queries the approved persisted `BadgeDetails($id: ID!)` document via the server
 * GraphQL query gateway to read `badge.createdAt` (Unix seconds) for an
 * inviter's profile badge. Throws on HTTP or GraphQL errors so callers fail
 * closed with 503.
 */
export async function defaultFetchInviterCreatedAt(
  profileBadgeId: bigint,
): Promise<number | null> {
  const query = PERSISTED_GRAPH_DOCUMENTS.get("BadgeDetails");
  if (!query) {
    throw new Error("Persisted BadgeDetails GraphQL document is missing");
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
        operationName: "BadgeDetails",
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
  if (invite.inviteExpiry > nowSeconds + BigInt(MAX_INVITE_EXPIRY_SECONDS)) {
    return fail(
      403,
      -32000,
      "Invitation expiry exceeds maximum allowed sponsorship window",
    );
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

  // V1 SocietyProtocolBadges.acceptInvite uses ECDSA.recover (EOA / EIP-7702 EOA).
  // Verify pure ECDSA locally (zero RPC calls) BEFORE on-chain / GraphQL reads.
  const validInviterSig = await matchesEcdsaTypedData(
    invite.inviter,
    inviteTypedData,
    invite.inviterSig,
  );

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

function clampBigInt(value: bigint, max: bigint): bigint {
  return value > max ? max : value;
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
 * Invite-gated dynamic ETH gas drip pipeline for POST /api/relay
 * (and read-only eligibility + quote for POST /api/relay?dryRun=1).
 *
 * Targets the audited V1 SocietyProtocolBadges contract without any contract
 * changes: simulates the user's V1 call, calculates the exact shortfall ETH
 * needed to execute on their own address `E` (including `acceptInvite` during
 * invited onboarding), and drips native ETH directly to `E`.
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
  const generateNonce = deps.generateNonce ?? randomClaimNonce;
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
  const {
    parsed,
    maxDripWei: signedMaxDripWei,
    nonce: signedNonce,
    deadline,
    signature,
  } = parsedBody;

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

  let signerCode: Hex | undefined;
  try {
    signerCode = await publicClient.getCode({ address: parsed.signer });
  } catch {
    return fail(503, -32603, "Unable to reach blockchain RPC");
  }

  const isContractSigner = isDeployedSmartContractCode(signerCode);
  if (isContractSigner) {
    // Deployed smart-contract wallets (e.g. Safe) cannot spend their own contract
    // ETH directly for L1 tx gas and could grief `onERC1155Received` / `receive()`.
    // Standard EOAs and EIP-7702 delegated EOAs (`0xef0100 || addr`) remain supported.
    return fail(
      403,
      -32000,
      "Smart contract wallets are not supported for native ETH gas sponsorship",
    );
  }
  const deadlineMaxSeconds = RELAY_EOA_MAX_DEADLINE_SECONDS;

  const currentMs = nowMs();
  const nowSeconds = BigInt(Math.floor(currentMs / 1000));

  // Step 3: For non-dryRun submits, verify deadline, replay nonce, and GasDrip
  // EIP-712 signature BEFORE running invite/subgraph reads or consuming limits.
  if (!dryRun) {
    if (
      signedMaxDripWei === undefined ||
      signedNonce === undefined ||
      deadline === undefined ||
      !signature
    ) {
      return fail(400, -32602, "Missing gas drip authorization parameters");
    }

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

    if (
      limitStore.hasConsumedClaimNonce({
        chainId,
        recipient: parsed.signer,
        nonce: signedNonce,
        now: currentMs,
      })
    ) {
      return fail(403, -32000, "Gas sponsorship request has already been used");
    }

    const gasDripTypedData = buildGasDripTypedData({
      chainId,
      verifyingContract: badgesAddr,
      recipient: parsed.signer,
      action: parsed.action,
      maxDripWei: signedMaxDripWei,
      nonce: signedNonce,
      deadline,
    });

    const validUserSig = await verifyContractCompatibleTypedData({
      publicClient,
      signer: parsed.signer,
      signerCode,
      typedData: gasDripTypedData,
      signature,
    });

    if (!validUserSig) {
      return fail(403, -32000, "Invalid signature");
    }
  }

  // Step 4: On-chain state & invite eligibility
  const inviterMinAgeDays = readNonNegativeIntEnv(
    env.RELAY_INVITER_MIN_AGE_DAYS,
    DEFAULT_INVITER_MIN_AGE_DAYS,
  );
  let inviteForDedup:
    | { inviter: Address; inviteNonce: bigint; inviteExpiry: bigint }
    | undefined;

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
        // Always require inviter to hold a real profile when an invite is attached
        // so throwaway EOAs cannot inflate createProfile drips with +acceptInvite gas.
        const inviteCheck = await verifyInviteEligibility({
          publicClient,
          chainId,
          badgesAddr,
          invitee: parsed.signer,
          invite: parsed.invite,
          nowSeconds,
          requireInviterProfile: true,
          inviterMinAgeDays: requireInvite ? inviterMinAgeDays : 0,
          fetchInviterCreatedAt,
        });
        if (!inviteCheck.ok) return inviteCheck;
        inviteForDedup = {
          inviter: parsed.invite.inviter,
          inviteNonce: parsed.invite.inviteNonce,
          inviteExpiry: parsed.invite.inviteExpiry,
        };
      }
    } else {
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
      inviteForDedup = {
        inviter: parsed.inviter,
        inviteNonce: parsed.inviteNonce,
        inviteExpiry: parsed.inviteExpiry,
      };
    }
  } catch {
    return fail(503, -32603, "Unable to verify on-chain eligibility right now");
  }

  // Step 5: Read-only invite dedup + action rate limits before simulation
  const step5Ms = nowMs();
  if (
    inviteForDedup &&
    limitStore.hasDrippedInvite({
      chainId,
      inviter: inviteForDedup.inviter,
      inviteNonce: inviteForDedup.inviteNonce,
      now: step5Ms,
    })
  ) {
    return fail(
      403,
      -32000,
      "Sponsored gas has already been claimed for this invitation",
    );
  }

  const preSimLimitCheck = limitStore.checkActionLimits({
    action: parsed.action,
    ip,
    user: parsed.signer,
    inviter: inviteForDedup?.inviter,
    now: step5Ms,
  });
  if (!preSimLimitCheck.ok) {
    return fail(
      preSimLimitCheck.status,
      preSimLimitCheck.code,
      preSimLimitCheck.message,
      { "retry-after": String(preSimLimitCheck.retryAfterSeconds) },
    );
  }

  // Acquire synchronous in-flight locks on submit before simulation/broadcast so
  // concurrent requests cannot observe stale 0 balance and double-drip.
  let inFlightLock: { ok: true; release: () => void } | null = null;
  if (!dryRun) {
    const lockKeys = [
      `user:${chainId}:${parsed.signer.toLowerCase()}`,
      ...(inviteForDedup
        ? [
            `invite:${chainId}:${inviteForDedup.inviter.toLowerCase()}:${inviteForDedup.inviteNonce.toString()}`,
          ]
        : []),
    ];
    const acquired = acquireInFlightLocks(lockKeys, step5Ms);
    if (!acquired.ok) {
      return fail(
        409,
        -32000,
        "A sponsored gas request is already in flight for this wallet",
      );
    }
    inFlightLock = acquired;
  }

  const releaseInFlight = () => {
    inFlightLock?.release();
  };

  // Step 6: Simulate the audited V1 contract call from `user` so we never drip
  // ETH for a transaction that would revert on-chain.
  const v1FunctionName =
    parsed.action === "createProfile"
      ? ("createProfile" as const)
      : ("acceptInvite" as const);
  const v1Args =
    parsed.action === "createProfile"
      ? ([parsed.metadataURI] as const)
      : ([
          parsed.inviter,
          parsed.inviteNonce,
          parsed.inviteExpiry,
          parsed.inviterSig,
        ] as const);

  const v1Calldata = encodeFunctionData({
    abi: SocietyProtocolBadgesABI,
    functionName: v1FunctionName,
    args: v1Args,
  });

  try {
    await publicClient.call({
      account: parsed.signer,
      to: badgesAddr,
      data: v1Calldata,
    });
  } catch (error) {
    releaseInFlight();
    const decoded = withDecodedRevert(error, {
      abi: SocietyProtocolBadgesABI,
      functionName: v1FunctionName,
      args: v1Args,
      address: badgesAddr,
    });
    const message = parseErrorMessage(decoded, "Transaction simulation reverted");
    return fail(400, -32000, message);
  }

  // Step 7: Dynamic gas cost, shortfall, and cap calculation
  const primaryGasCap = actionGasCap(parsed.action, env);
  let estimatedActionGas: bigint;
  try {
    estimatedActionGas = await publicClient.estimateGas({
      account: parsed.signer,
      to: badgesAddr,
      data: v1Calldata,
    });
  } catch {
    // Some RPCs reject `estimateGas` when `from` has 0 ETH even though `eth_call` succeeded.
    estimatedActionGas = DEFAULT_ACTION_GAS[parsed.action];
  }

  if (estimatedActionGas > primaryGasCap) {
    releaseInFlight();
    return fail(503, -32603, "Estimated gas exceeds sponsorship cap");
  }

  const bufferedPrimaryGas = clampBigInt(
    (estimatedActionGas * ACTION_GAS_HEADROOM_NUM) / ACTION_GAS_HEADROOM_DEN,
    primaryGasCap,
  );

  // When onboarding with a referral code, include acceptInvite gas in one drip
  // so the user never needs a second drip signature after createProfile mines.
  const includesAcceptInvite =
    parsed.action === "createProfile" && Boolean(parsed.invite);
  const bufferedAcceptInviteGas = includesAcceptInvite
    ? clampBigInt(
        (DEFAULT_ACTION_GAS.acceptInvite * ACTION_GAS_HEADROOM_NUM) /
          ACTION_GAS_HEADROOM_DEN,
        actionGasCap("acceptInvite", env),
      )
    : BigInt(0);

  const totalActionGas = bufferedPrimaryGas + bufferedAcceptInviteGas;

  let maxFeePerGas: bigint;
  let maxPriorityFeePerGas: bigint;
  let userBalance: bigint;
  let relayerBalance: bigint;
  try {
    const [fees, uBal, rBal] = await Promise.all([
      publicClient.estimateFeesPerGas(),
      publicClient.getBalance({ address: parsed.signer }),
      publicClient.getBalance({ address: relayerAccount.address }),
    ]);
    maxFeePerGas = fees.maxFeePerGas ?? BigInt(0);
    maxPriorityFeePerGas = fees.maxPriorityFeePerGas ?? BigInt(0);
    userBalance = uBal;
    relayerBalance = rBal;
  } catch {
    releaseInFlight();
    return fail(503, -32603, "Unable to estimate network fees right now");
  }

  if (maxFeePerGas <= BigInt(0)) {
    releaseInFlight();
    return fail(503, -32603, "Unable to estimate network fees right now");
  }

  const feeCheck = feeWithinSponsorshipCaps(
    { maxFeePerGas, maxPriorityFeePerGas },
    chainId,
  );
  if (!feeCheck.ok) {
    releaseInFlight();
    return fail(503, -32603, feeCheck.reason);
  }

  const bufferedMaxFeePerGas =
    (maxFeePerGas * FEE_SURGE_BUFFER_NUM) / FEE_SURGE_BUFFER_DEN;
  const requiredWei = totalActionGas * bufferedMaxFeePerGas;

  if (userBalance >= requiredWei) {
    releaseInFlight();
    return fail(403, -32000, "Wallet already has enough ETH for gas");
  }

  const dripWei = requiredWei - userBalance;
  const maxSingleDrip = maxDripWeiForChain(chainId, env);
  if (dripWei > maxSingleDrip) {
    releaseInFlight();
    return fail(503, -32603, "Estimated gas drip exceeds sponsorship cap");
  }

  // Check minimum relayer balance BEFORE EIP-7702 transfer `estimateGas` so an
  // underfunded relayer always surfaces 503 rather than a misleading 403.
  const minRelayerSpendWei = dripWei + EOA_ETH_TRANSFER_GAS * maxFeePerGas;
  if (relayerBalance < minRelayerSpendWei) {
    releaseInFlight();
    return fail(503, -32603, "Sponsorship relayer balance is too low");
  }

  // Standard EOA transfers always use 21,000 gas; EIP-7702 delegated EOAs
  // are estimated and bounded to prevent gas-griefing `receive()` hooks.
  let transferGasLimit = EOA_ETH_TRANSFER_GAS;
  if (signerCode && signerCode !== "0x") {
    try {
      const estTransfer = await publicClient.estimateGas({
        account: relayerAccount.address,
        to: parsed.signer,
        value: dripWei,
      });
      const bufferedTransfer = (estTransfer * BigInt(120)) / BigInt(100);
      if (bufferedTransfer > MAX_CONTRACT_DRIP_GAS) {
        releaseInFlight();
        return fail(
          403,
          -32000,
          "Recipient wallet cannot receive sponsored gas safely",
        );
      }
      transferGasLimit =
        bufferedTransfer > EOA_ETH_TRANSFER_GAS
          ? bufferedTransfer
          : EOA_ETH_TRANSFER_GAS;
    } catch {
      releaseInFlight();
      return fail(
        403,
        -32000,
        "Recipient wallet cannot receive sponsored gas safely",
      );
    }
  }

  const relayerGasCostWei = transferGasLimit * maxFeePerGas;
  const totalRelayerSpendWei = dripWei + relayerGasCostWei;
  const step8Ms = nowMs();

  const budgetCheck = limitStore.checkDailyBudget(
    totalRelayerSpendWei,
    step8Ms,
  );
  if (!budgetCheck.ok) {
    releaseInFlight();
    return fail(budgetCheck.status, budgetCheck.code, budgetCheck.message, {
      "retry-after": String(budgetCheck.retryAfterSeconds),
    });
  }

  if (relayerBalance < totalRelayerSpendWei) {
    releaseInFlight();
    return fail(503, -32603, "Sponsorship relayer balance is too low");
  }

  // Dry-run stops here and returns the exact quote + fresh one-time challenge nonce
  if (dryRun) {
    const quotedMaxDripWei = clampBigInt(
      (dripWei * QUOTE_DRIP_TOLERANCE_NUM) / QUOTE_DRIP_TOLERANCE_DEN,
      maxSingleDrip,
    );
    const challengeNonce = generateNonce();
    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        chainId,
        dripWei: dripWei.toString(),
        maxDripWei: quotedMaxDripWei.toString(),
        requiredWei: requiredWei.toString(),
        userBalanceWei: userBalance.toString(),
        nonce: challengeNonce.toString(),
        deadlineMaxSeconds,
        includesAcceptInvite,
        isContractSigner,
      },
    };
  }

  if (
    signedMaxDripWei === undefined ||
    signedNonce === undefined ||
    deadline === undefined
  ) {
    releaseInFlight();
    return fail(400, -32602, "Missing gas drip authorization parameters");
  }

  if (dripWei > signedMaxDripWei) {
    releaseInFlight();
    return fail(
      409,
      -32000,
      "Network gas prices increased while signing; please try again",
    );
  }

  // Step 8: Consume rate limits, replay guards, and daily budget atomically
  const limitConsume = limitStore.consumeActionLimits({
    action: parsed.action,
    ip,
    user: parsed.signer,
    inviter: inviteForDedup?.inviter,
    now: step8Ms,
  });
  if (!limitConsume.ok) {
    releaseInFlight();
    return fail(
      limitConsume.status,
      limitConsume.code,
      limitConsume.message,
      { "retry-after": String(limitConsume.retryAfterSeconds) },
    );
  }

  const deadlineMs = Number(deadline) * 1000;
  const claimConsume = limitStore.consumeClaimNonce({
    chainId,
    recipient: parsed.signer,
    nonce: signedNonce,
    deadlineMs: Number.isFinite(deadlineMs)
      ? deadlineMs
      : step8Ms + deadlineMaxSeconds * 1000,
    now: step8Ms,
  });
  if (!claimConsume.ok) {
    limitConsume.release();
    releaseInFlight();
    return fail(403, -32000, "Gas sponsorship request has already been used");
  }

  let inviteConsume: { ok: true; release: () => void } | null = null;
  if (inviteForDedup) {
    const inviteExpiryMs = Number(inviteForDedup.inviteExpiry) * 1000;
    const consumed = limitStore.consumeInviteDrip({
      chainId,
      inviter: inviteForDedup.inviter,
      inviteNonce: inviteForDedup.inviteNonce,
      inviteExpiryMs: Number.isFinite(inviteExpiryMs)
        ? inviteExpiryMs
        : undefined,
      now: step8Ms,
    });
    if (!consumed.ok) {
      claimConsume.release();
      limitConsume.release();
      releaseInFlight();
      return fail(
        403,
        -32000,
        "Sponsored gas has already been claimed for this invitation",
      );
    }
    inviteConsume = consumed;
  }

  const budgetReserve = limitStore.reserveDailyBudget(
    totalRelayerSpendWei,
    step8Ms,
  );
  if (!budgetReserve.ok) {
    inviteConsume?.release();
    claimConsume.release();
    limitConsume.release();
    releaseInFlight();
    return fail(
      budgetReserve.status,
      budgetReserve.code,
      budgetReserve.message,
      { "retry-after": String(budgetReserve.retryAfterSeconds) },
    );
  }

  // Step 9: Broadcast native ETH gas drip with nonce mutex + rebroadcast watcher
  try {
    const { hash } = await sendRelayedTransaction({
      chainId,
      account: relayerAccount,
      publicClient,
      to: parsed.signer,
      data: "0x",
      value: dripWei,
      gas: transferGasLimit,
      maxFeePerGas,
      maxPriorityFeePerGas,
      nowMs,
      rebroadcast: {
        ...deps.rebroadcast,
        reserveBumpBudget:
          deps.rebroadcast?.reserveBumpBudget ??
          ((extraWei) => {
            const extra = limitStore.reserveDailyBudget(extraWei, nowMs());
            return extra.ok ? extra.release : null;
          }),
      },
    });

    return {
      ok: true,
      status: 200,
      body: {
        hash,
        dripWei: dripWei.toString(),
      },
    };
  } catch (error) {
    // Only roll back replay/dedup/budget/in-flight guards on definitive
    // pre-broadcast RPC rejections. On ambiguous transport timeouts, the RPC
    // node may have already broadcast the ETH transfer, so keep guards held
    // to prevent double-dripping on retry.
    if (isDefinitivePreBroadcastError(error)) {
      budgetReserve.release();
      inviteConsume?.release();
      claimConsume.release();
      limitConsume.release();
      releaseInFlight();
    }
    return fail(503, -32603, "Failed to broadcast sponsored gas transfer");
  }
}
