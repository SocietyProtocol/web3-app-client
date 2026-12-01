/**
 * Serves IPFS images from the app's own origin (GET /ipfs/<cid>, see
 * src/app/ipfs/[cid]/route.ts) instead of sending the browser to the public
 * Filebase gateway.
 *
 * Why: browser blockers (uBlock Origin, Brave Shields and the phishing and
 * malware lists they ship with) block public IPFS gateway hosts, because
 * phishing pages are hosted on them. Visitors with such a blocker saw every
 * avatar, community picture and badge picture fail with
 * net::ERR_BLOCKED_BY_CLIENT. A blocker has no reason to block the app's own
 * origin.
 *
 * Why only images: a route that served ANY IPFS content under our domain is
 * exactly what gets a domain onto those phishing lists, and then the whole
 * app would be blocked. So the answer is passed on only when the gateway says
 * it is a raster or SVG image, with headers that stop a browser from treating
 * it as a page (nosniff, and a CSP sandbox with no scripts for SVG opened
 * directly). Everything else is refused.
 */
import { URLS } from "@/consts/urls";
import { TokenBucketLimiter } from "@/lib/aa/rate-limit";
import { e2eOverride } from "@/lib/e2e-overrides";

/** Images the proxy passes on. Anything else is refused with 415. */
export const ALLOWED_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/svg+xml",
]);

/** Largest image passed on. Profile and badge pictures are far smaller. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export const UPSTREAM_TIMEOUT_MS = 15_000;

/** IPFS content never changes for a CID: browsers and Cloudflare keep it a year. */
export const IMMUTABLE_CACHE = "public, max-age=31536000, immutable";

/** A missing CID may be pinned later: a short public cache only. */
const NOT_FOUND_CACHE = "public, max-age=300";

/**
 * Stops the answer from ever acting as a page: no scripts, no plugins, no
 * forms, sandboxed. An <img> ignores it; it matters only when someone opens
 * an SVG directly.
 */
export const IMAGE_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox";

// CIDv0 (base58btc multihash) and CIDv1 in base32 (lowercase, "b" prefix),
// the only two forms our pins, Filebase and the subgraph produce.
const CID_V0 = /^Qm[1-9A-HJ-NP-Za-km-z]{44}$/;
const CID_V1_BASE32 = /^b[a-z2-7]{50,120}$/;

export function isSupportedCid(value: string): boolean {
  return CID_V0.test(value) || CID_V1_BASE32.test(value);
}

/**
 * Per visitor IP: a burst of 1000 images refilling at 1000 a minute. A page
 * shows at most about a hundred pictures, and Cloudflare answers repeat
 * requests from its cache, so only floods from one address are stopped.
 */
const limiter = new TokenBucketLimiter(1000, 60_000);

export function takeImageRequest(ip: string): boolean {
  return limiter.take(ip);
}

/** The gateway the server fetches images from (the hermetic suite's fake S3 in e2e). */
export function imageUpstreamBase(): string {
  return (e2eOverride("E2E_IPFS_GATEWAY_URL") ?? URLS.IPFS_GATEWAY).replace(/\/+$/, "");
}

/** The media type without parameters, lowercased; "" when absent. */
export function mediaType(contentType: string | null): string {
  return (contentType ?? "").split(";", 1)[0]!.trim().toLowerCase();
}

export class ImageTooLargeError extends Error {}

/** The whole body, refusing it past `limit` bytes without reading further. */
export async function readLimited(
  response: Response,
  limit = MAX_IMAGE_BYTES,
): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) {
    await response.body?.cancel().catch(() => undefined);
    throw new ImageTooLargeError();
  }
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => undefined);
      throw new ImageTooLargeError();
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

/** Headers every answer of the route carries, success or not. */
export function baseHeaders(cacheControl: string): Record<string, string> {
  return {
    "cache-control": cacheControl,
    "x-content-type-options": "nosniff",
    "content-security-policy": IMAGE_CSP,
    "referrer-policy": "no-referrer",
  };
}

export { NOT_FOUND_CACHE };
