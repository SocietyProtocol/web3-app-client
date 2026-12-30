import { takeGraphqlRequest } from "@/lib/graphql-rate-limit-budget";
import { clientIp, VisitorLimiter } from "@/lib/rate-limit";
import { NextResponse, type NextRequest } from "next/server";

/** What a page loads from public/ and the build. Sending a file costs next to nothing. */
const FILES = /^\/(?:_next\/static|fonts|icons|images|logo|tokens|videos)\//;

/**
 * Resizing a picture takes far more memory and time than a page, and pages wait while it runs. So it has its own
 * allowance per visitor: 20 at once, then one a second. A page of the app asks for a few at most.
 */
const resizing = new VisitorLimiter(20, 20_000);

/**
 * Runs before everything but the routes in src/app/api and src/app/ipfs,
 * which have rules of their own.
 *
 * Pages are only ever read: the app has no server actions, so anything but
 * GET and HEAD is refused. Next.js sends that answer only once the body has
 * arrived, and keeps proxyClientMaxBodySize (next.config.ts) of it in memory.
 *
 * Badge and community pages query the gateway while they render, so page
 * views have an allowance per visitor, of the same size as the one of
 * /api/graphql. Refused methods count too.
 */
export function proxy(request: NextRequest) {
  const reads = request.method === "GET" || request.method === "HEAD";
  if (reads && FILES.test(request.nextUrl.pathname)) return NextResponse.next();

  const ip = clientIp(request.headers);
  // Next.js itself looks only at how the path starts.
  const retryAfter =
    reads && request.nextUrl.pathname.startsWith("/_next/image")
      ? Math.ceil(resizing.take(ip) / 1000) || undefined
      : takeGraphqlRequest(ip);
  if (retryAfter !== undefined) {
    return new NextResponse("Too many requests", {
      status: 429,
      headers: { "retry-after": String(retryAfter) },
    });
  }
  if (!reads) {
    return new NextResponse("Method not allowed", {
      status: 405,
      headers: { allow: "GET, HEAD" },
    });
  }
  return NextResponse.next();
}

export const config = {
  matcher: "/((?!api/|ipfs/).*)",
};
