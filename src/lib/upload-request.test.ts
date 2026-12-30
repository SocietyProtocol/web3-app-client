import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { pinJson } = vi.hoisted(() => ({ pinJson: vi.fn() }));
vi.mock("@/lib/filebase", () => ({ pinJson }));
vi.mock("@/lib/env", () => ({ env: { environment: "development", alchemyApiKey: "test" } }));

import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { POST } from "@/app/api/upload-metadata/route";
import { uploadMessage } from "@/lib/upload-message";
import { PICTURES } from "@/validation/uploadImage.samples";
import { handleUpload, resetUploadLimits } from "./upload-request";

const account = privateKeyToAccount(generatePrivateKey());

const ROUTE = "/api/upload-metadata";
const HOST = "app.example";

async function proof(body: string, timestamp: unknown = Date.now()) {
  const { address } = account;
  const message = await uploadMessage({ host: HOST, route: ROUTE, body, address, timestamp: timestamp as number });
  const signature = await account.signMessage({ message });
  return JSON.stringify({ address, message, signature, timestamp });
}

async function upload(content: unknown, { auth, ip = "203.0.113.9" }: { auth?: string; ip?: string } = {}) {
  const body = typeof content === "string" ? content : JSON.stringify(content);
  return new NextRequest(`https://${HOST}${ROUTE}`, {
    method: "POST",
    headers: { host: HOST, "x-auth-payload": auth ?? (await proof(body)), "cf-connecting-ip": ip },
    body,
  });
}

const PICTURE = `data:image/png;base64,${PICTURES["image/png"]}`;

describe("uploads", () => {
  beforeEach(() => {
    resetUploadLimits();
    pinJson.mockReset().mockResolvedValue("bafy");
  });

  it("pins what a new community sends", async () => {
    const badge = { name: "Member", imageUrl: PICTURE };
    const response = await POST(await upload([badge, badge, badge]));
    expect(response.status).toBe(200);
    expect(pinJson).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["too many items", Array.from({ length: 11 }, () => ({ name: "x" }))],
    ["too many pictures in one item", { pictures: Array.from({ length: 11 }, () => PICTURE) }],
    ["too much text", { description: "x".repeat(100_001) }],
  ])("refuses %s without pinning anything", async (_name, body) => {
    expect((await POST(await upload(body))).status).toBe(400);
    expect(pinJson).not.toHaveBeenCalled();
  });

  it("refuses a body larger than the limit", async () => {
    const pin = vi.fn();
    const response = await handleUpload(await upload("x".repeat(101)), ROUTE, 100, pin);
    expect(response.status).toBe(413);
    expect(pin).not.toHaveBeenCalled();
  });

  it.each([["never"], [{}], [1.5]])("refuses a signed proof whose time is %j", async (timestamp) => {
    const response = await POST(await upload({ name: "x" }, { auth: await proof('{"name":"x"}', timestamp) }));
    expect(response.status).toBe(401);
    expect(pinJson).not.toHaveBeenCalled();
  });

  it.each(["null", "7", '{"address":{},"message":[1],"signature":1,"timestamp":1}'])(
    "refuses the proof %s instead of failing",
    async (auth) => {
      expect((await POST(await upload({ name: "x" }, { auth }))).status).toBe(401);
    },
  );

  it("hands over only the content that was signed, and frees the place of a refused upload", async () => {
    const pin = vi.fn(async () => NextResponse.json({}));
    const auth = await proof('{"name":"x"}');
    for (let i = 0; i < 3; i += 1) {
      expect((await handleUpload(await upload({ name: "y" }, { auth }), ROUTE, 1000, pin)).status).toBe(401);
    }
    expect(pin).not.toHaveBeenCalled();
    expect((await handleUpload(await upload({ name: "x" }, { auth }), ROUTE, 1000, pin)).status).toBe(200);
    expect(pin.mock.calls).toEqual([[{ name: "x" }]]);
  });

  it("reads no body without a free place", async () => {
    const { headers } = await upload({});
    headers.delete("content-length");
    const pulled = [0, 0, 0];
    let finish = () => {};
    const done = new Promise<void>((resolve) => (finish = resolve));
    const answers = pulled.map((_, i) => {
      const body = new ReadableStream<Uint8Array>(
        {
          async pull(controller) {
            pulled[i] += 1;
            await done;
            controller.enqueue(new TextEncoder().encode("{}"));
            controller.close();
          },
        },
        { highWaterMark: 0 },
      );
      const request = new NextRequest(`https://${HOST}${ROUTE}`, { method: "POST", headers, body, duplex: "half" });
      return handleUpload(request, ROUTE, 1000, async () => NextResponse.json({}));
    });
    expect((await answers[2]).status).toBe(503);
    finish();
    expect((await Promise.all(answers)).map(({ status }) => status)).toEqual([200, 200, 503]);
    expect(pulled).toEqual([1, 1, 0]);
  });

  it("gives each visitor 30 uploads, whatever the wallet", async () => {
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now);
    const auth = "{}"; // refused after the allowance is taken
    for (let i = 0; i < 30; i += 1) {
      expect((await POST(await upload({}, { auth }))).status).toBe(401);
    }
    const refused = await POST(await upload({}, { auth }));
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("60");
    expect((await refused.json()).resetTime).toBe(now + 60_000);
    expect((await POST(await upload({}, { auth, ip: "203.0.113.10" }))).status).toBe(401);
    vi.restoreAllMocks();
  });

  it("handles two of one visitor at the same time", async () => {
    let finish = () => {};
    const done = new Promise<void>((resolve) => (finish = resolve));
    const pin = async () => {
      await done;
      return NextResponse.json({});
    };
    // Three networks of the same /48.
    const requests = await Promise.all([1, 2, 3].map((i) => upload({}, { ip: `2001:db8:1:${i}::1` })));
    const answers = requests.map((request) => handleUpload(request, ROUTE, 1000, pin));
    expect((await Promise.race(answers)).status).toBe(503);
    finish();
    expect((await Promise.all(answers)).map(({ status }) => status).sort()).toEqual([200, 200, 503]);
  });

  it("gives up on a body that hardly arrives, and frees the place", async () => {
    const cancelled = vi.fn();
    const slow = async (sendBytes: number) => {
      const body = new ReadableStream({
        start: (controller) => controller.enqueue(new Uint8Array(sendBytes)),
        cancel: cancelled,
      });
      const headers = (await upload({})).headers;
      headers.delete("content-length");
      return new NextRequest("https://app.example/", { method: "POST", headers, body, duplex: "half" });
    };
    const requests = [await slow(1), await slow(160_000)];
    const next = await upload({});
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: Date.now() });
    try {
      const statuses: number[] = [];
      for (const request of requests) {
        void handleUpload(request, ROUTE, 1_000_000, vi.fn()).then(({ status }) => statuses.push(status));
      }
      await vi.waitFor(() => expect(vi.getTimerCount()).toBe(2));
      await vi.advanceTimersByTimeAsync(10_000);
      expect(statuses).toEqual([408]);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(statuses).toEqual([408, 408]);
      expect(cancelled).toHaveBeenCalledTimes(2);
      expect((await handleUpload(next, ROUTE, 1000, async () => NextResponse.json({}))).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });

  it("handles four at the same time and frees the places again", async () => {
    let finish = () => {};
    const done = new Promise<void>((resolve) => (finish = resolve));
    const pin = async () => {
      await done;
      return NextResponse.json({});
    };
    const requests = await Promise.all(Array.from({ length: 5 }, (_, i) => upload({}, { ip: `203.0.113.${i}` })));
    const answers = requests.map((request) => handleUpload(request, ROUTE, 1000, pin));
    expect((await Promise.race(answers)).status).toBe(503);
    finish();
    expect((await Promise.all(answers)).map(({ status }) => status).sort()).toEqual([200, 200, 200, 200, 503]);
    expect((await handleUpload(await upload({}), ROUTE, 1000, pin)).status).toBe(200);
  });
});
