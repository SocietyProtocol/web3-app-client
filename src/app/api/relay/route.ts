import { clientIp } from "@/lib/rate-limit";
import {
  RELAY_MAX_BODY_BYTES,
  handleRelayHealth,
  handleRelayPost,
} from "@/lib/relay";
import { getRelayLimitStore } from "@/lib/relay-limits";

export const runtime = "nodejs";

class RequestBodyTooLargeError extends Error {}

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

async function readLimitedBody(request: Request): Promise<string> {
  const declaredLength = request.headers.get("content-length");
  if (declaredLength) {
    const parsedLength = Number(declaredLength);
    if (Number.isFinite(parsedLength) && parsedLength > RELAY_MAX_BODY_BYTES) {
      throw new RequestBodyTooLargeError();
    }
  }

  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > RELAY_MAX_BODY_BYTES) {
        await reader.cancel();
        throw new RequestBodyTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(body);
}

export async function GET() {
  const result = await handleRelayHealth();
  return jsonResponse(
    result.body,
    result.status,
    result.ok ? undefined : result.headers,
  );
}

export async function POST(request: Request) {
  const ip = clientIp(request.headers);
  const ipRateCheck = getRelayLimitStore().takeIpRequest(ip);
  if (!ipRateCheck.ok) {
    return jsonError(
      ipRateCheck.status,
      ipRateCheck.code,
      ipRateCheck.message,
      { "retry-after": String(ipRateCheck.retryAfterSeconds) },
    );
  }

  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    return jsonError(415, -32600, "Relay requests must use application/json");
  }

  let parsedJson: unknown;
  try {
    const rawBody = await readLimitedBody(request);
    parsedJson = JSON.parse(rawBody);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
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
