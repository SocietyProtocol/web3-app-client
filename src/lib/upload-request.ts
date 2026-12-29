import { authenticateRequest } from "@/lib/auth";
import { VisitorLimiter, clientIp, ipSubnetKey } from "@/lib/rate-limit";
import { BodyTooLargeError, BodyTooSlowError, readText } from "@/lib/read-body";
import { NextRequest, NextResponse } from "next/server";

/**
 * Uploads one visitor may send at once; one more is allowed every minute.
 * A signature alone limits nobody: a new wallet costs nothing.
 */
const VISITOR_UPLOADS = 30;
const VISITOR_REFILL_MS = 30 * 60 * 1000;

/** Uploads handled at the same time. Each one is held in memory whole. */
const MAX_AT_ONCE = 4;

const MAX_AT_ONCE_PER_VISITOR = 2;

/**
 * For the body to arrive: 10 seconds and one more for every 16 KB received,
 * at most 60. Whoever sends next to nothing soon loses the place.
 */
const bodyTimeout = (received: number) => Math.min(60_000, 10_000 + received / 16);

const limiter = new VisitorLimiter(VISITOR_UPLOADS, VISITOR_REFILL_MS);
/** The visitor of every upload being handled. */
const running: string[] = [];

export function uploadError(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

/**
 * What every route that pins to IPFS does first: the visitor's allowance, the
 * wallet's signed proof, then the JSON body up to `maxBytes`. `pin` gets the
 * parsed body and answers the request.
 */
export async function handleUpload(
  request: NextRequest,
  maxBytes: number,
  pin: (body: unknown) => Promise<NextResponse>,
): Promise<NextResponse> {
  const ip = clientIp(request.headers);
  const waitMs = limiter.take(ip);
  if (waitMs > 0) {
    return NextResponse.json(
      { error: "Too many uploads", resetTime: Date.now() + waitMs },
      { status: 429, headers: { "retry-after": String(Math.ceil(waitMs / 1000)) } },
    );
  }

  const auth = await authenticateRequest(request);
  if (!auth.authenticated) {
    return uploadError(auth.error || "Authentication required", 401);
  }

  // For IPv6 the larger network: with a /48 one person has thousands of the smaller ones.
  const visitor = ipSubnetKey(ip, 48) ?? ip;
  const own = running.filter((other) => other === visitor).length;
  if (running.length >= MAX_AT_ONCE || own >= MAX_AT_ONCE_PER_VISITOR) {
    return uploadError("Too many uploads at the moment. Please try again.", 503);
  }
  running.push(visitor);
  try {
    let body: unknown;
    try {
      body = JSON.parse(await readText(request, maxBytes, bodyTimeout));
    } catch (error) {
      if (error instanceof BodyTooLargeError) {
        return uploadError("The upload is too large. Each image can be up to 2MB.", 413);
      }
      if (error instanceof BodyTooSlowError) return uploadError("The upload took too long", 408);
      return uploadError("Invalid JSON in request body", 400);
    }
    return await pin(body);
  } finally {
    running.splice(running.indexOf(visitor), 1);
  }
}

/** Forgets every visitor (tests). */
export function resetUploadLimits() {
  limiter.reset();
}
