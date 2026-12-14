import {
  type Abi,
  type Address,
  type Hex,
  encodeFunctionData,
  getAddress,
  isHex,
} from "viem";
import { SocietyProtocolBadgesABI } from "@/abis/SocietyProtocolBadges";
import {
  type RelayDryRunRequest,
  type RelayDryRunResponse,
  type RelayErrorBody,
  type RelayInvitePayload,
  type RelaySubmitRequest,
  type RelaySubmitResponse,
  buildAcceptInviteTypedData,
  buildCreateProfileTypedData,
  buildUpdateProfileURITypedData,
} from "@/lib/relay-typed-data";
import { SponsorshipUnavailableError } from "@/lib/sponsorship-errors";
import { isSponsoredCall } from "@/lib/sponsorship-policy";

export const RELAY_ENDPOINT = "/api/relay";

const DEADLINE_CLOCK_BUFFER_SECONDS = 30;
const MIN_DEADLINE_SECONDS = 60;

/**
 * Client-side feature flag for relayed sponsorship. Must be explicitly enabled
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
 * if it matches the pure sponsorship allowlist (`isSponsoredCall`) and is one
 * of the three `*WithSig` Badges actions.
 */
export function toRelayDryRunRequest(
  call: SponsoredCallCandidate,
): RelayDryRunRequest | null {
  if (
    call.functionName !== "createProfile" &&
    call.functionName !== "updateProfileURI" &&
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

  if (call.functionName === "updateProfileURI") {
    const [id, newUri] = args;
    if (
      (typeof id !== "bigint" && typeof id !== "number" && typeof id !== "string") ||
      typeof newUri !== "string"
    ) {
      return null;
    }
    return {
      action: "updateProfileURI",
      chainId: call.chainId,
      args: {
        user,
        id: BigInt(id).toString(),
        newUri,
      },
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

export function buildRelayTypedDataForRequest(params: {
  chainId: number;
  verifyingContract: Address;
  request: RelayDryRunRequest;
  nonce: bigint;
  deadline: bigint;
}) {
  const { chainId, verifyingContract, request, nonce, deadline } = params;
  if (request.action === "createProfile") {
    return buildCreateProfileTypedData({
      chainId,
      verifyingContract,
      user: request.args.user,
      metadataURI: request.args.metadataURI,
      nonce,
      deadline,
    });
  }
  if (request.action === "updateProfileURI") {
    return buildUpdateProfileURITypedData({
      chainId,
      verifyingContract,
      user: request.args.user,
      id: BigInt(request.args.id),
      newUri: request.args.newUri,
      nonce,
      deadline,
    });
  }
  return buildAcceptInviteTypedData({
    chainId,
    verifyingContract,
    invitee: request.args.invitee,
    inviter: request.args.inviter,
    inviteNonce: BigInt(request.args.inviteNonce),
    inviteExpiry: BigInt(request.args.inviteExpiry),
    nonce,
    deadline,
  });
}

/**
 * Call shape stored for `withDecodedRevert` in case a relayed `*WithSig`
 * transaction reverts on chain after broadcast.
 */
export function buildWithSigCallForRevertDecoding(params: {
  address: Address;
  request: RelayDryRunRequest;
  deadline: bigint;
  signature: Hex;
}) {
  const { address, request, deadline, signature } = params;
  if (request.action === "createProfile") {
    return {
      address,
      abi: SocietyProtocolBadgesABI,
      functionName: "createProfileWithSig",
      args: [request.args.user, request.args.metadataURI, deadline, signature],
    };
  }
  if (request.action === "updateProfileURI") {
    return {
      address,
      abi: SocietyProtocolBadgesABI,
      functionName: "updateProfileURIWithSig",
      args: [
        request.args.user,
        BigInt(request.args.id),
        request.args.newUri,
        deadline,
        signature,
      ],
    };
  }
  return {
    address,
    abi: SocietyProtocolBadgesABI,
    functionName: "acceptInviteWithSig",
    args: [
      request.args.invitee,
      request.args.inviter,
      BigInt(request.args.inviteNonce),
      BigInt(request.args.inviteExpiry),
      request.args.inviterSig,
      deadline,
      signature,
    ],
  };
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

export type ParsedDryRunResult = {
  chainId: number;
  nonce: bigint;
  deadlineMaxSeconds: number;
  isContractSigner: boolean;
};

/**
 * Calls `POST /api/relay?dryRun=1` before asking the wallet to sign.
 * Any refusal (403/429/503/network error) throws `SponsorshipUnavailableError`
 * so the caller falls back cleanly to the wallet-paid path.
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
    typeof data.nonce !== "string" ||
    !/^\d+$/.test(data.nonce) ||
    typeof data.deadlineMaxSeconds !== "number"
  ) {
    throw new SponsorshipUnavailableError(
      new Error("Invalid relay dry-run response"),
    );
  }

  return {
    chainId: data.chainId,
    nonce: BigInt(data.nonce),
    deadlineMaxSeconds: data.deadlineMaxSeconds,
    isContractSigner: Boolean(data.isContractSigner),
  };
}

/**
 * Submits a signed EIP-712 request to `POST /api/relay`.
 * Called AFTER the user has signed — failures MUST NOT throw
 * `SponsorshipUnavailableError`, so `useTransaction` never auto-pays after signing.
 */
export async function submitRelayedCall(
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
      "Could not reach the sponsorship relayer after signing. Please try again.",
      { cause: error },
    );
  }

  if (!response.ok) {
    const message = await parseErrorMessageFromResponse(
      response,
      `Sponsored request failed (${response.status})`,
    );
    throw new Error(message);
  }

  let data: Partial<RelaySubmitResponse>;
  try {
    data = (await response.json()) as Partial<RelaySubmitResponse>;
  } catch (error) {
    throw new Error("Invalid response from sponsorship relayer", {
      cause: error,
    });
  }

  if (!data?.hash || !isHex(data.hash)) {
    throw new Error("Sponsorship relayer did not return a transaction hash");
  }

  return { hash: data.hash };
}
