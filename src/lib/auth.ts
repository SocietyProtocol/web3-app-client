import { createPublicClient, http, isHex, verifyMessage } from "viem";
import { mainnet, sepolia } from "viem/chains";
import { NextRequest } from "next/server";
import { env } from "@/lib/env";
import { isContractWalletSignature } from "@/lib/contract-signature";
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

export function generateAuthMessage(
  address: string,
  timestamp: number
): string {
  return `Sign this message to authenticate with Society Protocol.\n\nAddress: ${address}\nTimestamp: ${timestamp}`;
}

/**
 * Verifies the authentication payload from the client
 * Checks signature validity and message freshness
 */
export async function verifyAuth(
  payload: AuthPayload
): Promise<{ valid: boolean; error?: string }> {
  // Check timestamp freshness
  const now = Date.now();
  const messageAge = now - payload.timestamp;

  if (messageAge > MESSAGE_EXPIRY_MS) {
    return { valid: false, error: "Message expired" };
  }

  if (messageAge < -MAX_CLOCK_AHEAD_MS) {
    return { valid: false, error: "Invalid timestamp" };
  }

  const expectedMessage = generateAuthMessage(
    payload.address,
    payload.timestamp,
  );

  if (payload.message !== expectedMessage) {
    return { valid: false, error: "Message format mismatch" };
  }

  try {
    const isValid = await verifyMessage({
      address: payload.address as `0x${string}`,
      message: payload.message,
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
 * Extracts and verifies authentication from request headers
 */
export async function authenticateRequest(
  request: NextRequest
): Promise<{ authenticated: boolean; address?: string; error?: string }> {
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
  // The age check in verifyAuth compares numbers, so it needs a whole number.
  if (
    typeof address !== "string" ||
    typeof message !== "string" ||
    !isHex(signature) ||
    !Number.isSafeInteger(timestamp)
  ) {
    return { authenticated: false, error: "Invalid authentication format" };
  }

  const verification = await verifyAuth({
    address,
    message,
    signature,
    timestamp: timestamp as number,
  });

  if (!verification.valid) {
    return { authenticated: false, error: verification.error };
  }

  return { authenticated: true, address };
}
