import { NextRequest } from "next/server";
import { hashMessage } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ env: { environment: "development", alchemyApiKey: "test" } }));

import { authenticateRequest } from "@/lib/auth";
import { BodyTooLargeError } from "@/lib/read-body";
import { uploadMessage } from "@/lib/upload-message";

const NOW = Date.UTC(2026, 0, 15, 12);
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const account = privateKeyToAccount(`0x${"11".repeat(32)}`);

const BODY = JSON.stringify({ name: "Ada" });
const UPLOAD = { host: "app.example", route: "/api/profile", body: BODY } as const;

/** Sends `body` to /api/profile of app.example, at most 100 bytes of it. */
const send = (payload: string, body = BODY) =>
  authenticateRequest(
    new NextRequest("https://app.example/api/profile", {
      method: "POST",
      headers: { "x-auth-payload": payload, host: "app.example" },
      body,
    }),
    "/api/profile",
    100,
  );

/** The header for an upload that differs from UPLOAD in `change`. */
async function signed(change: Partial<Parameters<typeof uploadMessage>[0]> = {}) {
  const message = await uploadMessage({ ...UPLOAD, address: account.address, timestamp: NOW, ...change });
  const signature = await account.signMessage({ message });
  return { address: account.address, message, signature, timestamp: NOW };
}

const OUT_OF_DATE = {
  authenticated: false,
  error: "This page is out of date. Please reload it and try again.",
};

/**
 * Signs the message for this timestamp, so that only the timestamp can be the
 * reason for a refusal. `json` is the timestamp as written in the header.
 */
async function sendSigned(timestamp: unknown, json = JSON.stringify(timestamp)) {
  const { address, message, signature } = await signed({ timestamp: timestamp as number });
  const rest = JSON.stringify({ address, message, signature });
  return send(json === undefined ? rest : `${rest.slice(0, -1)},"timestamp":${json}}`);
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  // No test here may ask the chain.
  vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("no network in this test"))));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("authenticateRequest", () => {
  it.each([
    ["just signed", NOW],
    ["signed five minutes ago", NOW - 5 * MINUTE],
    ["signed on a device whose clock is a minute fast", NOW + MINUTE],
  ])("accepts a request %s", async (_name, timestamp) => {
    expect(await sendSigned(timestamp)).toEqual({
      authenticated: true,
      address: account.address,
      body: BODY,
    });
  });

  it.each([
    ["more than five minutes old", NOW - 5 * MINUTE - 1, "Message expired"],
    ["in seconds", NOW / 1000, "Message expired"],
    ["negative", -NOW, "Message expired"],
    ["more than a minute ahead", NOW + MINUTE + 1, "Invalid timestamp"],
    ["far ahead", Number.MAX_SAFE_INTEGER, "Invalid timestamp"],
  ])("refuses a timestamp that is %s", async (_name, timestamp, error) => {
    expect(await sendSigned(timestamp)).toEqual({ authenticated: false, error });
  });

  it.each<[string, unknown, string?]>([
    ["a word", "soon"],
    ["the text NaN", "NaN"],
    ["the text Infinity", "Infinity"],
    ["blank text", " "],
    ["the right number as text", String(NOW)],
    ["Infinity", Infinity, "1e999"],
    ["-Infinity", -Infinity, "-1e999"],
    ["a fraction", NOW - 0.5],
    ["too large to be exact", 2 ** 53],
    ["a list", [NOW]],
    ["an object", {}],
    ["true", true],
  ])("refuses a timestamp that is %s", async (_name, timestamp, json) => {
    expect(await sendSigned(timestamp, json)).toEqual({
      authenticated: false,
      error: "Invalid authentication format",
    });
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    // JSON has no NaN: it is written as null.
    ["NaN", NaN],
    ["null", null],
    ["zero", 0],
  ])("refuses a timestamp that is %s", async (_name, timestamp) => {
    expect(await sendSigned(timestamp)).toEqual({
      authenticated: false,
      error: "Missing authentication fields",
    });
  });

  it("refuses NaN written into the header, which is not JSON", async () => {
    expect(await sendSigned(NaN, "NaN")).toEqual({
      authenticated: false,
      error: "Invalid authentication format",
    });
  });

  it.each(["null", "1", "[]", '"text"'])("refuses the header %s", async (header) => {
    expect(await send(header)).toEqual({
      authenticated: false,
      error: "Missing authentication fields",
    });
  });

  it.each([
    ["address", 1],
    ["message", ["text"]],
    ["signature", "not hex"],
  ])("refuses a wrong kind of %s", async (field, value) => {
    const payload = { ...(await signed()), [field]: value };
    expect(await send(JSON.stringify(payload))).toEqual({
      authenticated: false,
      error: "Invalid authentication format",
    });
  });

  it("refuses a timestamp other than the one that was signed", async () => {
    expect(await sendSigned(NOW - 1, String(NOW))).toEqual(OUT_OF_DATE);
  });

  it.each([
    ["another site", { host: "staging.example" }],
    ["another port of the site", { host: "app.example:8443" }],
    ["the other route", { route: "/api/upload-metadata" }],
    ["another content", { body: JSON.stringify({ name: "Bob" }) }],
    ["the same content written in another way", { body: `${BODY} ` }],
  ] as const)("refuses a signature for %s", async (_name, change) => {
    expect(await send(JSON.stringify(await signed(change)))).toEqual(OUT_OF_DATE);
  });

  it("refuses the message of a page opened before the content was part of it", async () => {
    const message = `Sign this message to authenticate with Society Protocol.\n\nAddress: ${account.address}\nTimestamp: ${NOW}`;
    const signature = await account.signMessage({ message });
    expect(await send(JSON.stringify({ address: account.address, message, signature, timestamp: NOW }))).toEqual(
      OUT_OF_DATE,
    );
  });

  it("checks the signature against its own message, not the one that was sent", async () => {
    const { message } = await signed();
    const { signature } = await signed({ body: "{}" });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await send(
      JSON.stringify({ address: account.address, message, signature, timestamp: NOW }),
    );
    expect(result.authenticated).toBe(false);
  });

  it("does not count the time the body takes to arrive", async () => {
    const payload = JSON.stringify(await signed());
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        vi.setSystemTime(NOW + 6 * MINUTE);
        controller.enqueue(new TextEncoder().encode(BODY));
        controller.close();
      },
    }, { highWaterMark: 0 });
    const request = new NextRequest("https://app.example/api/profile", {
      method: "POST",
      headers: { "x-auth-payload": payload, host: "app.example" },
      body,
      duplex: "half",
    });
    expect(await authenticateRequest(request, "/api/profile", 100)).toMatchObject({ authenticated: true });
  });

  it("stops at a body larger than the limit", async () => {
    await expect(send(JSON.stringify(await signed()), "x".repeat(101))).rejects.toThrow(BodyTooLargeError);
  });

  it("asks a contract wallet about the same message", async () => {
    const wallet = "0x00000000000000000000000000000000000000aa";
    const payload = { ...(await signed({ address: wallet })), address: wallet };
    const asked: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const text = init?.body ? String(init.body) : await (input as Request).text();
        const { id, method, params } = JSON.parse(text);
        if (method === "eth_call") asked.push(params[0].data);
        const result = method === "eth_getCode" ? "0x6001" : `0x1626ba7e${"0".repeat(56)}`;
        return Response.json({ jsonrpc: "2.0", id, result });
      }),
    );

    expect(await send(JSON.stringify(payload))).toMatchObject({ authenticated: true, address: wallet });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain(hashMessage(payload.message).slice(2));

    expect(await send(JSON.stringify(payload), "{}")).toEqual(OUT_OF_DATE);
    expect(asked).toHaveLength(1);
  });
});

describe("uploadMessage", () => {
  it("says in plain words what is signed", async () => {
    expect(await uploadMessage({ ...UPLOAD, body: "abc", address: account.address, timestamp: NOW })).toBe(
      [
        "Sign this message to confirm an upload to Society Protocol. It costs nothing.",
        "",
        "Site: app.example",
        "Action: Save a profile",
        `Address: ${account.address}`,
        `Timestamp: ${NOW}`,
        "Content (SHA-256): ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
      ].join("\n"),
    );
  });
});
