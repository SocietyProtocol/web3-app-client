import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetGraphqlRateLimit } from "@/lib/graphql-rate-limit-budget";
import { proxy } from "./proxy";

const visit = (method: string, ip = "203.0.113.5", path = "/badges/1") =>
  proxy(new NextRequest(`https://app.example${path}`, { method, headers: { "cf-connecting-ip": ip } }));

describe("proxy", () => {
  beforeEach(() => resetGraphqlRateLimit());

  it("lets page views through", () => {
    for (const method of ["GET", "HEAD"]) {
      expect(visit(method).headers.get("x-middleware-next")).toBe("1");
    }
  });

  it.each(["POST", "PUT", "PATCH", "DELETE"])("refuses %s", (method) => {
    const response = visit(method);
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET, HEAD");
  });

  it("counts refused methods against the visitor, also on files", () => {
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    for (let i = 0; i < 300; i += 1) {
      expect(visit("POST").status).toBe(405);
      expect(visit("POST", undefined, "/icons/home.svg").status).toBe(405);
    }
    expect(visit("POST").status).toBe(429);
    expect(visit("GET").status).toBe(429);
    vi.restoreAllMocks();
  });

  it("limits one visitor without affecting others", () => {
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    const answers = Array.from({ length: 601 }, () => visit("GET").status);
    expect(answers.filter((status) => status === 429)).toHaveLength(1);
    expect(visit("GET", "203.0.113.6").status).toBe(200);
    expect(visit("GET", "203.0.113.5", "/icons/home.svg").status).toBe(200);
    vi.restoreAllMocks();
  });

  it("lets one visitor resize 20 pictures at once, then one a second, apart from the pages", () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    const resize = (ip?: string) => visit("GET", ip, "/_next/image?url=%2Fimages%2Fcommunity.png&w=96&q=75");
    for (let i = 0; i < 20; i += 1) expect(resize().status).toBe(200);
    const refused = resize();
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("1");
    expect(visit("GET").status).toBe(200);
    expect(resize("203.0.113.6").status).toBe(200);
    now.mockReturnValue(1_700_000_001_000);
    expect(resize().status).toBe(200);
    expect(resize().status).toBe(429);
    vi.restoreAllMocks();
  });
});
