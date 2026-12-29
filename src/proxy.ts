import { takeGraphqlRequest } from "@/lib/graphql-rate-limit-budget";
import { clientIp } from "@/lib/rate-limit";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Runs before every page, not before API routes or files.
 *
 * Pages are only ever read: the app has no server actions, so anything but
 * GET and HEAD is refused before Next.js looks at the body. And because badge
 * and community pages query the gateway while they render, page views have an
 * allowance per visitor, of the same size as the one of /api/graphql.
 */
export function proxy(request: NextRequest) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new NextResponse("Method not allowed", {
      status: 405,
      headers: { allow: "GET, HEAD" },
    });
  }
  const retryAfter = takeGraphqlRequest(clientIp(request.headers));
  if (retryAfter !== undefined) {
    return new NextResponse("Too many requests", {
      status: 429,
      headers: { "retry-after": String(retryAfter) },
    });
  }
  return NextResponse.next();
}

export const config = {
  matcher: "/((?!api/|ipfs/|_next/static/).*)",
};
