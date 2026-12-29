import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, HEAD } from "./route";
import { MAX_IMAGE_BYTES } from "@/lib/ipfs-image-proxy";

const CID_V1 = "bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku";
const CID_V0 = "QmRhwofYvALvraN6PzjVZ8J3EzswPTax8Hrn9LzDWSh57d";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

let ipCounter = 0;
/** A fresh visitor IP per request, so the per-IP budget never interferes. */
function request(path: string, headers: Record<string, string> = {}) {
  ipCounter += 1;
  return new Request(`https://app.example${path}`, {
    headers: { "cf-connecting-ip": `198.51.100.${ipCounter % 250}`, ...headers },
  });
}

const ctx = (cid: string) => ({ params: Promise.resolve({ cid }) });

function upstream(body: BodyInit | null, init: ResponseInit) {
  return vi.fn().mockResolvedValue(new Response(body, init));
}

describe("GET /ipfs/[cid]", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("serves an image from the Filebase gateway with immutable caching and safe headers", async () => {
    const fetchMock = upstream(PNG, { status: 200, headers: { "content-type": "image/png" } });
    vi.stubGlobal("fetch", fetchMock);

    const response = await GET(request(`/ipfs/${CID_V1}`), ctx(CID_V1));

    expect(fetchMock).toHaveBeenCalledWith(
      `https://ipfs.filebase.io/ipfs/${CID_V1}`,
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PNG);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("content-length")).toBe(String(PNG.byteLength));
    expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-security-policy")).toContain("sandbox");
    expect(response.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(response.headers.get("etag")).toBe(`"${CID_V1}"`);
    expect(response.headers.get("content-disposition")).toBe("inline");
  });

  it("accepts CIDv0 and strips media type parameters", async () => {
    vi.stubGlobal("fetch", upstream(PNG, { status: 200, headers: { "content-type": "IMAGE/JPEG; charset=binary" } }));
    const response = await GET(request(`/ipfs/${CID_V0}`), ctx(CID_V0));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
  });

  it("serves SVG, sandboxed so a script inside it cannot run when opened directly", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
    vi.stubGlobal("fetch", upstream(svg, { status: 200, headers: { "content-type": "image/svg+xml" } }));
    const response = await GET(request(`/ipfs/${CID_V1}`), ctx(CID_V1));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-security-policy")).toMatch(/default-src 'none'.*sandbox/);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-disposition")).toBe("attachment");
  });

  it.each([
    ["an HTML page", "text/html; charset=utf-8"],
    ["JSON metadata", "application/json"],
    ["a script", "application/javascript"],
    ["an unknown type", "application/octet-stream"],
    ["no content type", ""],
  ])("refuses %s: only images are served under our domain", async (_name, type) => {
    const headers: Record<string, string> = type ? { "content-type": type } : {};
    vi.stubGlobal("fetch", upstream("<html><form>Connect wallet</form></html>", { status: 200, headers }));
    const response = await GET(request(`/ipfs/${CID_V1}`), ctx(CID_V1));
    expect(response.status).toBe(415);
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await response.text()).not.toContain("<form>");
  });

  it.each([
    ["a path", "..%2Fetc%2Fpasswd"],
    ["a URL", "https:%2F%2Fevil.example"],
    ["a short word", "e2eheaderavatar"],
    ["a CID with a subpath", `${CID_V1}%2Findex.html`],
    ["an uppercase base32 CID", CID_V1.toUpperCase()],
  ])("refuses %s without calling the gateway", async (_name, cid) => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await GET(request(`/ipfs/${cid}`), ctx(decodeURIComponent(cid)));
    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers 304 to a revalidation without calling the gateway", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await GET(request(`/ipfs/${CID_V1}`, { "if-none-match": `"${CID_V1}"` }), ctx(CID_V1));
    expect(response.status).toBe(304);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([400, 404, 410])("passes on a gateway %i as 404 with a short cache", async (status) => {
    vi.stubGlobal("fetch", upstream("not found", { status }));
    const response = await GET(request(`/ipfs/${CID_V1}`), ctx(CID_V1));
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("public, max-age=300");
  });

  it("answers 502 without caching when the gateway fails", async () => {
    vi.stubGlobal("fetch", upstream("boom", { status: 500 }));
    const response = await GET(request(`/ipfs/${CID_V1}`), ctx(CID_V1));
    expect(response.status).toBe(502);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("answers 502 without caching when the gateway cannot be reached", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    const response = await GET(request(`/ipfs/${CID_V1}`), ctx(CID_V1));
    expect(response.status).toBe(502);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("refuses an image declared larger than the limit", async () => {
    vi.stubGlobal(
      "fetch",
      upstream(PNG, {
        status: 200,
        headers: { "content-type": "image/png", "content-length": String(MAX_IMAGE_BYTES + 1) },
      }),
    );
    const response = await GET(request(`/ipfs/${CID_V1}`), ctx(CID_V1));
    expect(response.status).toBe(413);
  });

  it("refuses an image that turns out larger than the limit while reading", async () => {
    const chunk = new Uint8Array(1024 * 1024);
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += chunk.byteLength;
        controller.enqueue(chunk);
        if (sent > MAX_IMAGE_BYTES + chunk.byteLength) controller.close();
      },
    });
    vi.stubGlobal("fetch", upstream(body, { status: 200, headers: { "content-type": "image/png" } }));
    const response = await GET(request(`/ipfs/${CID_V1}`), ctx(CID_V1));
    expect(response.status).toBe(413);
  });

  it("passes a picture of declared length on while it is still coming in", async () => {
    let finish = () => {};
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(PNG.slice(0, 4));
        finish = () => {
          controller.enqueue(PNG.slice(4));
          controller.close();
        };
      },
    });
    vi.stubGlobal(
      "fetch",
      upstream(body, {
        status: 200,
        headers: { "content-type": "image/png", "content-length": String(PNG.byteLength) },
      }),
    );
    const response = await GET(request(`/ipfs/${CID_V1}`), ctx(CID_V1));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-length")).toBe(String(PNG.byteLength));
    finish();
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PNG);
  });

  it.each([
    ["all of it is sent", (response: Response) => response.arrayBuffer()],
    ["the reader stops early", (response: Response) => response.body!.cancel()],
  ])("keeps no timer, and so no picture in memory, once %s", async (_when, finish) => {
    vi.useFakeTimers();
    try {
      const headers = { "content-type": "image/png", "content-length": String(PNG.byteLength) };
      vi.stubGlobal("fetch", upstream(PNG, { status: 200, headers }));
      const response = await GET(request(`/ipfs/${CID_V1}`), ctx(CID_V1));
      expect(vi.getTimerCount()).toBe(1);
      await finish(response);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("counts all addresses of one IPv6 network as one visitor", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => new Response(PNG, { status: 200, headers: { "content-type": "image/png" } })),
    );
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    let last = 0;
    for (let i = 0; i < 1001; i += 1) {
      const from = { "cf-connecting-ip": `2001:db8:1:2::${i.toString(16)}` };
      last = (await GET(request(`/ipfs/${CID_V1}`, from), ctx(CID_V1))).status;
    }
    expect(last).toBe(429);
  });

  it("answers HEAD with the headers and no body", async () => {
    vi.stubGlobal("fetch", upstream(PNG, { status: 200, headers: { "content-type": "image/png" } }));
    const response = await HEAD(request(`/ipfs/${CID_V1}`), ctx(CID_V1));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(await response.text()).toBe("");
  });

  it("limits one visitor flooding the route, without affecting others", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => new Response(PNG, { status: 200, headers: { "content-type": "image/png" } })),
    );
    // Frozen clock: otherwise a slow machine refills the bucket while the
    // requests run, and none is refused.
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    const flood = { "cf-connecting-ip": "203.0.113.77" };
    let refused = 0;
    for (let i = 0; i < 1001; i += 1) {
      const response = await GET(request(`/ipfs/${CID_V1}`, flood), ctx(CID_V1));
      if (response.status === 429) refused += 1;
    }
    expect(refused).toBe(1);
    const other = await GET(request(`/ipfs/${CID_V1}`), ctx(CID_V1));
    expect(other.status).toBe(200);
  });
});
