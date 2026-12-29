import { authenticateRequest } from "@/lib/auth";
import { TokenBucketLimiter, clientIp, ipSubnetKey } from "@/lib/rate-limit";
import { BodyTooLargeError, readText } from "@/lib/read-body";
import { NextRequest, NextResponse } from "next/server";

/**
 * Uploads one visitor may send at once; one more is allowed every minute.
 * A signature alone limits nobody: a new wallet costs nothing.
 */
const VISITOR_UPLOADS = 30;
const VISITOR_REFILL_MS = 30 * 60 * 1000;

/** Uploads handled at the same time. Each one is held in memory whole. */
const MAX_AT_ONCE = 4;

/** For the body to arrive, so slow senders cannot keep the places above. */
const BODY_TIMEOUT_MS = 60_000;

const limiter = new TokenBucketLimiter(VISITOR_UPLOADS, VISITOR_REFILL_MS);
let running = 0;

export function uploadError(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

async function readInTime(request: Request, maxBytes: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooSlow = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Body took too long")), BODY_TIMEOUT_MS);
  });
  try {
    return await Promise.race([readText(request, maxBytes), tooSlow]);
  } finally {
    clearTimeout(timer);
  }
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
  const visitor = ipSubnetKey(ip) ?? ip;
  if (!limiter.take(visitor)) {
    const waitMs = limiter.msUntilToken(visitor);
    return NextResponse.json(
      { error: "Too many uploads", resetTime: Date.now() + waitMs },
      { status: 429, headers: { "retry-after": String(Math.ceil(waitMs / 1000)) } },
    );
  }

  const auth = await authenticateRequest(request);
  if (!auth.authenticated) {
    return uploadError(auth.error || "Authentication required", 401);
  }

  if (running >= MAX_AT_ONCE) {
    return uploadError("Too many uploads at the moment. Please try again.", 503);
  }
  running += 1;
  try {
    let body: unknown;
    try {
      body = JSON.parse(await readInTime(request, maxBytes));
    } catch (error) {
      return error instanceof BodyTooLargeError
        ? uploadError("Request body is too large", 413)
        : uploadError("Invalid JSON in request body", 400);
    }
    return await pin(body);
  } finally {
    running -= 1;
  }
}

/** Forgets every visitor (tests). */
export function resetUploadLimits() {
  limiter.reset();
}
