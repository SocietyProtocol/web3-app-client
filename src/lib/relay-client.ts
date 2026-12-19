import {
  type Abi,
  type Address,
  type Hex,
  encodeFunctionData,
  getAddress,
  isHex,
} from "viem";
import {
  type RelayDryRunRequest,
  type RelayDryRunResponse,
  type RelayErrorBody,
  type RelayInvitePayload,
  type RelaySubmitRequest,
  type RelaySubmitResponse,
  buildGasDripTypedData,
} from "@/lib/relay-typed-data";
import { SponsorshipUnavailableError } from "@/lib/sponsorship-errors";
import { isSponsoredCall } from "@/lib/sponsorship-policy";

export const RELAY_ENDPOINT = "/api/relay";

const DEADLINE_CLOCK_BUFFER_SECONDS = 30;
const MIN_DEADLINE_SECONDS = 60;

/**
 * Client-side feature flag for gas-drip sponsorship. Must be explicitly enabled
 * (`NEXT_PUBLIC_SPONSORSHIP_ENABLED="true"`) so deployments can ship with
 * sponsorship off and turn it on cleanly.
 */
export function isClientSponsorshipEnabled(): boolean {
  return process.env.NEXT_PUBLIC_SPONSORSHIP_ENABLED === "true";
}

export type SponsoredCallCandidate = {
  chainId: number;
  address: Address;
  abi: readonly unknown[];
  functionName: string;
  args?: readonly unknown[];
  value?: bigint;
  user: Address;
  invite?: RelayInvitePayload;
};

/**
 * Converts a contract write candidate into a `/api/relay` payload if and only
 * if it matches the pure sponsorship allowlist (`isSponsoredCall`) and is an
 * eligible onboarding/invitation Badges action (`createProfile` or
 * `acceptInvite`). Repeatable actions like `updateProfileURI` are excluded.
 */
export function toRelayDryRunRequest(
  call: SponsoredCallCandidate,
): RelayDryRunRequest | null {
  if (
    call.functionName !== "createProfile" &&
    call.functionName !== "acceptInvite"
  ) {
    return null;
  }

  let data: Hex;
  try {
    data = encodeFunctionData({
      abi: call.abi as Abi,
      functionName: call.functionName,
      args: call.args ?? [],
    });
  } catch {
    return null;
  }

  if (
    !isSponsoredCall({
      chainId: call.chainId,
      to: call.address,
      data,
      value: call.value,
    })
  ) {
    return null;
  }

  const user = getAddress(call.user);
  const args = call.args ?? [];

  if (call.functionName === "createProfile") {
    const metadataURI = args[0];
    if (typeof metadataURI !== "string") return null;
    return {
      action: "createProfile",
      chainId: call.chainId,
      args: { user, metadataURI },
      ...(call.invite ? { invite: call.invite } : {}),
    };
  }

  const [inviter, inviteNonce, inviteExpiry, inviterSig] = args;
  if (
    typeof inviter !== "string" ||
    (typeof inviteNonce !== "bigint" &&
      typeof inviteNonce !== "number" &&
      typeof inviteNonce !== "string") ||
    (typeof inviteExpiry !== "bigint" &&
      typeof inviteExpiry !== "number" &&
      typeof inviteExpiry !== "string") ||
    typeof inviterSig !== "string" ||
    !isHex(inviterSig)
  ) {
    return null;
  }

  return {
    action: "acceptInvite",
    chainId: call.chainId,
    args: {
      invitee: user,
      inviter: getAddress(inviter as Address),
      inviteNonce: BigInt(inviteNonce).toString(),
      inviteExpiry: BigInt(inviteExpiry).toString(),
      inviterSig,
    },
  };
}

/**
 * Computes a deadline inside the server's max window with a small transit/clock
 * buffer so a signature never arrives a second past the EOA 10-minute cap.
 */
export function computeRelayDeadline(
  deadlineMaxSeconds: number,
  nowSeconds = Math.floor(Date.now() / 1000),
): bigint {
  const safeWindow =
    deadlineMaxSeconds > MIN_DEADLINE_SECONDS + DEADLINE_CLOCK_BUFFER_SECONDS
      ? deadlineMaxSeconds - DEADLINE_CLOCK_BUFFER_SECONDS
      : Math.max(1, deadlineMaxSeconds - 5);
  return BigInt(nowSeconds) + BigInt(safeWindow);
}

export function buildGasDripTypedDataForRequest(params: {
  chainId: number;
  verifyingContract: Address;
  request: RelayDryRunRequest;
  maxDripWei: bigint;
  nonce: bigint;
  deadline: bigint;
}) {
  const { chainId, verifyingContract, request, maxDripWei, nonce, deadline } =
    params;
  const recipient =
    request.action === "createProfile"
      ? request.args.user
      : request.args.invitee;
  return buildGasDripTypedData({
    chainId,
    verifyingContract,
    recipient,
    action: request.action,
    maxDripWei,
    nonce,
    deadline,
  });
}

async function parseErrorMessageFromResponse(
  response: Response,
  fallback: string,
): Promise<string> {
  try {
    const json = (await response.json()) as Partial<RelayErrorBody>;
    if (
      json &&
      typeof json === "object" &&
      json.error &&
      typeof json.error.message === "string" &&
      json.error.message.trim()
    ) {
      return json.error.message;
    }
  } catch {
    // Non-JSON response (e.g. Cloudflare 429 HTML/text page).
  }
  return fallback;
}

function isDecimalString(value: unknown): value is string {
  return typeof value === "string" && /^\d+$/.test(value);
}

export type ParsedDryRunResult = {
  chainId: number;
  dripWei: bigint;
  maxDripWei: bigint;
  requiredWei: bigint;
  userBalanceWei: bigint;
  nonce: bigint;
  deadlineMaxSeconds: number;
  includesAcceptInvite: boolean;
  isContractSigner: boolean;
};

/**
 * Calls `POST /api/relay?dryRun=1` before asking the wallet to sign.
 * Any refusal (403/429/503/network error, including when the wallet already
 * holds enough ETH for gas) throws `SponsorshipUnavailableError` so the caller
 * falls back cleanly to the wallet-paid path.
 */
export async function dryRunRelay(
  request: RelayDryRunRequest,
  signal?: AbortSignal,
): Promise<ParsedDryRunResult> {
  let response: Response;
  try {
    response = await fetch(`${RELAY_ENDPOINT}?dryRun=1`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request),
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new SponsorshipUnavailableError(error);
  }

  if (!response.ok) {
    const message = await parseErrorMessageFromResponse(
      response,
      `Relay dry-run refused (${response.status})`,
    );
    throw new SponsorshipUnavailableError(new Error(message));
  }

  let data: Partial<RelayDryRunResponse>;
  try {
    data = (await response.json()) as Partial<RelayDryRunResponse>;
  } catch (error) {
    throw new SponsorshipUnavailableError(error);
  }

  if (
    data?.ok !== true ||
    typeof data.chainId !== "number" ||
    !isDecimalString(data.dripWei) ||
    !isDecimalString(data.maxDripWei) ||
    !isDecimalString(data.requiredWei) ||
    !isDecimalString(data.userBalanceWei) ||
    !isDecimalString(data.nonce) ||
    typeof data.deadlineMaxSeconds !== "number"
  ) {
    throw new SponsorshipUnavailableError(
      new Error("Invalid relay dry-run response"),
    );
  }

  return {
    chainId: data.chainId,
    dripWei: BigInt(data.dripWei),
    maxDripWei: BigInt(data.maxDripWei),
    requiredWei: BigInt(data.requiredWei),
    userBalanceWei: BigInt(data.userBalanceWei),
    nonce: BigInt(data.nonce),
    deadlineMaxSeconds: data.deadlineMaxSeconds,
    includesAcceptInvite: Boolean(data.includesAcceptInvite),
    isContractSigner: Boolean(data.isContractSigner),
  };
}

/**
 * Submits a signed EIP-712 GasDrip request to `POST /api/relay`.
 * Called AFTER the user has signed — failures MUST NOT throw
 * `SponsorshipUnavailableError`, so `useTransaction` never auto-pays after signing.
 */
export async function submitGasDrip(
  request: RelaySubmitRequest,
): Promise<RelaySubmitResponse> {
  let response: Response;
  try {
    response = await fetch(RELAY_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request),
    });
  } catch (error) {
    throw new Error(
      "Could not reach the gas sponsorship service after signing. Please try again.",
      { cause: error },
    );
  }

  if (!response.ok) {
    const message = await parseErrorMessageFromResponse(
      response,
      `Sponsored gas request failed (${response.status})`,
    );
    throw new Error(message);
  }

  let data: Partial<RelaySubmitResponse>;
  try {
    data = (await response.json()) as Partial<RelaySubmitResponse>;
  } catch (error) {
    throw new Error("Invalid response from gas sponsorship service", {
      cause: error,
    });
  }

  if (!data?.hash || !isHex(data.hash) || !isDecimalString(data.dripWei)) {
    throw new Error("Gas sponsorship service did not return a transaction hash");
  }

  return { hash: data.hash, dripWei: data.dripWei };
}
