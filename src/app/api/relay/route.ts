import { clientIp } from "@/lib/rate-limit";
import { BodyTooLargeError, readText } from "@/lib/read-body";
import {
  RELAY_MAX_BODY_BYTES,
  handleRelayHealth,
  handleRelayPost,
} from "@/lib/relay";
import { getRelayLimitStore } from "@/lib/relay-limits";

export const runtime = "nodejs";

function jsonResponse(
  body: unknown,
  status: number,
  headers?: Record<string, string>,
) {
  return Response.json(body, {
    status,
    headers: { "cache-control": "no-store", ...headers },
  });
}

function jsonError(
  status: number,
  code: number,
  message: string,
  headers?: Record<string, string>,
) {
  return jsonResponse({ error: { code, message } }, status, headers);
}

/** The 429 for a visitor who asks too often, or undefined. */
function refuseTooMany(ip: string) {
  const check = getRelayLimitStore().takeIpRequest(ip);
  if (check.ok) return undefined;
  return jsonError(check.status, check.code, check.message, {
    "retry-after": String(check.retryAfterSeconds),
  });
}

export async function GET(request: Request) {
  // With sponsorship on, every answer costs an RPC call.
  const refused = refuseTooMany(clientIp(request.headers));
  if (refused) return refused;

  const result = await handleRelayHealth();
  return jsonResponse(
    result.body,
    result.status,
    result.ok ? undefined : result.headers,
  );
}

export async function POST(request: Request) {
  const ip = clientIp(request.headers);
  const refused = refuseTooMany(ip);
  if (refused) return refused;

  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    return jsonError(415, -32600, "Relay requests must use application/json");
  }

  let parsedJson: unknown;
  try {
    const rawBody = await readText(request, RELAY_MAX_BODY_BYTES);
    parsedJson = JSON.parse(rawBody);
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      return jsonError(413, -32600, "Relay request body is too large");
    }
    return jsonError(400, -32700, "Invalid JSON in relay request body");
  }

  const url = new URL(request.url);
  const dryRun = url.searchParams.get("dryRun") === "1";

  const result = await handleRelayPost({
    body: parsedJson,
    dryRun,
    ip,
  });

  return jsonResponse(
    result.body,
    result.status,
    result.ok ? undefined : result.headers,
  );
}

export function PUT() {
  return jsonError(405, -32600, "Method not allowed", { allow: "GET, POST" });
}

export function PATCH() {
  return jsonError(405, -32600, "Method not allowed", { allow: "GET, POST" });
}

export function DELETE() {
  return jsonError(405, -32600, "Method not allowed", { allow: "GET, POST" });
}
