import { clientIp } from "@/lib/rate-limit";
import {
  ALLOWED_IMAGE_TYPES,
  baseHeaders,
  IMMUTABLE_CACHE,
  imageUpstreamBase,
  isSupportedCid,
  MAX_IMAGE_BYTES,
  mediaType,
  NOT_FOUND_CACHE,
  takeImageRequest,
  TRANSFER_TIMEOUT_MS,
  UPSTREAM_TIMEOUT_MS,
} from "@/lib/ipfs-image-proxy";
import { BodyTooLargeError, readBody } from "@/lib/read-body";

// Images from IPFS, served from the app's own origin so browser blockers do
// not block them. Images only: see src/lib/ipfs-image-proxy.ts for why.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function refuse(status: number, message: string, cacheControl = "no-store", extra?: HeadersInit) {
  return new Response(message, {
    status,
    headers: { ...baseHeaders(cacheControl), "content-type": "text/plain; charset=utf-8", ...extra },
  });
}

async function serve(request: Request, cid: string, withBody: boolean) {
  if (!isSupportedCid(cid)) {
    return refuse(400, "Not an IPFS CID", NOT_FOUND_CACHE);
  }

  const etag = `"${cid}"`;
  if (request.headers.get("if-none-match")?.split(",").some((tag) => tag.trim() === etag)) {
    return new Response(null, { status: 304, headers: { ...baseHeaders(IMMUTABLE_CACHE), etag } });
  }

  if (!takeImageRequest(clientIp(request.headers))) {
    return refuse(429, "Too many image requests", "no-store", { "retry-after": "5" });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const upstream = await fetch(`${imageUpstreamBase()}/${cid}`, {
      headers: {
        accept: [...ALLOWED_IMAGE_TYPES].join(", "),
        // Not compressed: the declared length is then the length of the picture.
        "accept-encoding": "identity",
      },
      signal: controller.signal,
    });

    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => undefined);
      // 400: the gateway could not parse the CID; 404/410: nothing pinned under it.
      if ([400, 404, 410].includes(upstream.status)) {
        return refuse(404, "Image not found", NOT_FOUND_CACHE);
      }
      console.warn(`[ipfs] ${cid}: the gateway answered ${upstream.status}; answering 502`);
      return refuse(502, "The IPFS gateway did not answer");
    }

    const type = mediaType(upstream.headers.get("content-type"));
    if (!ALLOWED_IMAGE_TYPES.has(type)) {
      await upstream.body?.cancel().catch(() => undefined);
      return refuse(415, "Only images are served here", NOT_FOUND_CACHE);
    }

    // With a declared length the picture is passed on as it comes in, so many
    // large ones at once cannot fill the server's memory. Without one it has
    // to be read first, to refuse it when it turns out too large.
    const declared = upstream.headers.get("content-length");
    let body: BodyInit | null;
    let length: string;
    if (declared && Number(declared) <= MAX_IMAGE_BYTES && !upstream.headers.has("content-encoding")) {
      // Cleared when all is sent, and also when the reader stops early, as Next.js does with a picture too large to
      // resize: until then the timer keeps what was read in memory.
      const transfer = setTimeout(() => controller.abort(), TRANSFER_TIMEOUT_MS).unref();
      const done = () => clearTimeout(transfer);
      // `as`: TypeScript does not know `cancel` yet.
      body = upstream.body?.pipeThrough(new TransformStream({ flush: done, cancel: done } as Transformer)) ?? null;
      length = declared;
    } else {
      const bytes = await readBody(upstream, MAX_IMAGE_BYTES);
      body = bytes;
      length = String(bytes.byteLength);
    }
    if (!withBody && body instanceof ReadableStream) await body.cancel().catch(() => undefined);

    return new Response(withBody ? body : null, {
      status: 200,
      headers: {
        ...baseHeaders(IMMUTABLE_CACHE),
        "content-type": type,
        "content-length": length,
        "content-disposition": "inline",
        "cross-origin-resource-policy": "cross-origin",
        etag,
        // Opened directly, an SVG is saved instead of shown: it can look like
        // a page of the app and hold links. An <img> ignores this.
        ...(type === "image/svg+xml" && { "content-disposition": "attachment" }),
      },
    });
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      return refuse(413, "Image is too large", NOT_FOUND_CACHE);
    }
    if (controller.signal.aborted) {
      console.warn(`[ipfs] ${cid}: no answer from the gateway in ${UPSTREAM_TIMEOUT_MS} ms; answering 504`);
      return refuse(504, "The IPFS gateway took too long");
    }
    console.warn(
      `[ipfs] ${cid}: the gateway could not be reached (${error instanceof Error ? error.name : "unknown error"}); answering 502`,
    );
    return refuse(502, "The IPFS gateway could not be reached");
  } finally {
    clearTimeout(timeout);
  }
}

type Context = { params: Promise<{ cid: string }> };

export async function GET(request: Request, { params }: Context) {
  return serve(request, (await params).cid, true);
}

export async function HEAD(request: Request, { params }: Context) {
  return serve(request, (await params).cid, false);
}
