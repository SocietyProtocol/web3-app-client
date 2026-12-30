import { authenticateRequest } from "@/lib/auth";
import { VisitorLimiter, clientIp, ipSubnetKey } from "@/lib/rate-limit";
import { BodyTooLargeError, BodyTooSlowError } from "@/lib/read-body";
import type { UploadRoute } from "@/lib/upload-message";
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

const limiter = new VisitorLimiter(VISITOR_UPLOADS, VISITOR_REFILL_MS);
/** The visitor of every upload being handled. */
const running: string[] = [];

export function uploadError(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

/**
 * What every route that pins to IPFS does first: the visitor's allowance, a
 * place among the uploads being handled, then the JSON body up to `maxBytes`
 * and the wallet's signature for it. The place comes first because checking the
 * signature takes the whole body. `pin` gets the parsed body and answers the
 * request.
 */
export async function handleUpload(
  request: NextRequest,
  route: UploadRoute,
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
      const auth = await authenticateRequest(request, route, maxBytes);
      if (!auth.authenticated) return uploadError(auth.error, 401);
      body = JSON.parse(auth.body);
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
