import { createPublicClient, http, isHex, verifyMessage } from "viem";
import { mainnet, sepolia } from "viem/chains";
import { NextRequest } from "next/server";
import { env } from "@/lib/env";
import { isContractWalletSignature } from "@/lib/contract-signature";
import { readText } from "@/lib/read-body";
import { uploadMessage, type UploadRoute } from "@/lib/upload-message";
import { e2eOverride } from "@/lib/e2e-overrides";

export interface AuthPayload {
  address: string;
  message: string;
  signature: `0x${string}`;
  timestamp: number;
}

const MESSAGE_EXPIRY_MS = 5 * 60 * 1000; // 5 minutes
// The device that signs may have a clock that runs a little ahead of ours.
const MAX_CLOCK_AHEAD_MS = 60 * 1000;

/**
 * For the body to arrive: 10 seconds and one more for every 16 KB received,
 * at most 60. Whoever sends next to nothing soon loses the place among the uploads.
 */
const bodyTimeout = (received: number) => Math.min(60_000, 10_000 + received / 16);

function authPublicClient() {
  const chain = env.environment === "production" ? mainnet : sepolia;
  return createPublicClient({
    chain,
    transport: http(
      // Hermetic browser tests only: a local fork. Ignored in production.
      e2eOverride("E2E_RPC_URL") ??
        `https://${chain.id === mainnet.id ? "eth-mainnet" : "eth-sepolia"}.g.alchemy.com/v2/${env.alchemyApiKey}`,
    ),
  });
}

/**
 * Verifies that the wallet in the authentication payload signed this very
 * upload. authenticateRequest checks the age of the message.
 */
export async function verifyAuth(
  payload: AuthPayload,
  upload: { host: string; route: UploadRoute; body: string },
): Promise<{ valid: boolean; error?: string }> {
  const expectedMessage = await uploadMessage({
    ...upload,
    address: payload.address,
    timestamp: payload.timestamp,
  });

  // A page opened before a release that changed the message gets here too.
  if (payload.message !== expectedMessage) {
    return {
      valid: false,
      error: "This page is out of date. Please reload it and try again.",
    };
  }

  try {
    const isValid = await verifyMessage({
      address: payload.address as `0x${string}`,
      message: expectedMessage,
      signature: payload.signature,
    });

    if (isValid) return { valid: true };

    if (await isContractWalletSignature(payload, authPublicClient())) {
      return { valid: true };
    }

    return { valid: false, error: "Invalid signature" };
  } catch (error) {
    console.error("Signature verification error:", error);
    return { valid: false, error: "Signature verification failed" };
  }
}

/**
 * Verifies the authentication in the request headers against the body, and
 * returns the body. Throws BodyTooLargeError when it is larger than `maxBytes`,
 * and BodyTooSlowError when it takes too long to arrive.
 */
export async function authenticateRequest(
  request: NextRequest,
  route: UploadRoute,
  maxBytes: number,
): Promise<
  | { authenticated: true; address: string; body: string }
  | { authenticated: false; error: string }
> {
  const authHeader = request.headers.get("x-auth-payload");

  if (!authHeader) {
    return { authenticated: false, error: "Missing authentication" };
  }

  let payload: Partial<Record<keyof AuthPayload, unknown>> | null;
  try {
    payload = JSON.parse(authHeader);
  } catch {
    return { authenticated: false, error: "Invalid authentication format" };
  }

  const { address, message, signature, timestamp } = payload ?? {};
  if (!address || !message || !signature || !timestamp) {
    return { authenticated: false, error: "Missing authentication fields" };
  }
  // The age check below compares numbers, so it needs a whole number.
  if (
    typeof address !== "string" ||
    typeof message !== "string" ||
    !isHex(signature) ||
    !Number.isSafeInteger(timestamp)
  ) {
    return { authenticated: false, error: "Invalid authentication format" };
  }

  // Before the body is read, so a slow connection does not add to the age.
  const messageAge = Date.now() - (timestamp as number);
  if (messageAge > MESSAGE_EXPIRY_MS) {
    return { authenticated: false, error: "Message expired" };
  }
  if (messageAge < -MAX_CLOCK_AHEAD_MS) {
    return { authenticated: false, error: "Invalid timestamp" };
  }

  const body = await readText(request, maxBytes, bodyTimeout);
  const verification = await verifyAuth(
    { address, message, signature, timestamp: timestamp as number },
    // The proxy in front routes by this header, so it is a name of this site.
    { host: request.headers.get("host") ?? "", route, body },
  );

  if (!verification.valid) {
    return {
      authenticated: false,
      error: verification.error ?? "Authentication required",
    };
  }

  return { authenticated: true, address, body };
}
