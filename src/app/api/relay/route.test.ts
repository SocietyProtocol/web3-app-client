import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { handleRelayHealthMock, handleRelayPostMock } = vi.hoisted(() => ({
  handleRelayHealthMock: vi.fn(),
  handleRelayPostMock: vi.fn(),
}));

vi.mock("@/lib/relay", () => ({
  RELAY_MAX_BODY_BYTES: 256 * 1024,
  handleRelayHealth: handleRelayHealthMock,
  handleRelayPost: handleRelayPostMock,
}));

import { DELETE, GET, PATCH, POST, PUT } from "@/app/api/relay/route";
import { resetRelayLimitStore } from "@/lib/relay-limits";

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  resetRelayLimitStore();
});

describe("/api/relay HTTP route", () => {
  it("GET delegates to handleRelayHealth with cache-control: no-store", async () => {
    handleRelayHealthMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: {
        enabled: false,
        chainId: 11155111,
        address: null,
        balanceWei: null,
        lowBalance: false,
      },
    });

    const res = await GET(new Request("http://localhost/api/relay"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      enabled: false,
      chainId: 11155111,
      address: null,
      balanceWei: null,
      lowBalance: false,
    });
  });

  it("limits health checks per visitor, before any RPC call", async () => {
    vi.stubEnv("RELAY_IP_REQUESTS_PER_MINUTE", "1");
    resetRelayLimitStore();
    handleRelayHealthMock.mockResolvedValue({ ok: true, status: 200, body: {} });
    const ask = (ip: string) =>
      GET(new Request("http://localhost/api/relay", { headers: { "cf-connecting-ip": ip } }));

    expect((await ask("203.0.113.1")).status).toBe(200);
    expect((await ask("203.0.113.1")).status).toBe(429);
    expect((await ask("203.0.113.2")).status).toBe(200);
    expect(handleRelayHealthMock).toHaveBeenCalledTimes(2);
  });

  it("enforces per-IP HTTP request rate limit before JSON parsing or RPC/GraphQL calls", async () => {
    vi.stubEnv("RELAY_IP_REQUESTS_PER_MINUTE", "2");
    resetRelayLimitStore();

    handleRelayPostMock.mockResolvedValue({
      ok: true,
      status: 200,
      body: { ok: true, chainId: 11155111, nonce: "0", deadlineMaxSeconds: 600, isContractSigner: false },
    });

    const makeReq = () =>
      new Request("http://localhost/api/relay?dryRun=1", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": "203.0.113.99",
        },
        body: JSON.stringify({ action: "createProfile", args: {} }),
      });

    expect((await POST(makeReq())).status).toBe(200);
    expect((await POST(makeReq())).status).toBe(200);

    const third = await POST(makeReq());
    expect(third.status).toBe(429);
    expect(third.headers.get("retry-after")).toBeTruthy();
    expect(handleRelayPostMock).toHaveBeenCalledTimes(2);
  });

  it("rejects non-JSON content-type with 415", async () => {
    const req = new Request("http://localhost/api/relay", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "hello",
    });
    const res = await POST(req);
    expect(res.status).toBe(415);
    expect(handleRelayPostMock).not.toHaveBeenCalled();
  });

  it("rejects oversized body (>256KB) by content-length and by streamed size with 413", async () => {
    const byHeader = new Request("http://localhost/api/relay", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": String(300 * 1024),
      },
      body: "{}",
    });
    expect((await POST(byHeader)).status).toBe(413);

    const huge = JSON.stringify({ data: "x".repeat(260 * 1024) });
    const byStream = new Request("http://localhost/api/relay", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: huge,
    });
    expect((await POST(byStream)).status).toBe(413);
    expect(handleRelayPostMock).not.toHaveBeenCalled();
  });

  it("rejects invalid JSON with 400", async () => {
    const req = new Request("http://localhost/api/relay", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{bad-json",
    });
    expect((await POST(req)).status).toBe(400);
    expect(handleRelayPostMock).not.toHaveBeenCalled();
  });

  it("forwards dryRun=1, parsed JSON, and Cloudflare clientIp to handleRelayPost", async () => {
    handleRelayPostMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: {
        ok: true,
        chainId: 11155111,
        nonce: "0",
        deadlineMaxSeconds: 600,
        isContractSigner: false,
      },
    });

    const req = new Request("http://localhost/api/relay?dryRun=1", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.42",
      },
      body: JSON.stringify({ action: "createProfile", args: {} }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(handleRelayPostMock).toHaveBeenCalledWith({
      body: { action: "createProfile", args: {} },
      dryRun: true,
      ip: "203.0.113.42",
    });
  });

  it("returns 405 with Allow: GET, POST for unsupported methods", () => {
    for (const fn of [PUT, PATCH, DELETE]) {
      const res = fn();
      expect(res.status).toBe(405);
      expect(res.headers.get("allow")).toBe("GET, POST");
    }
  });
});
