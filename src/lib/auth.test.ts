import { NextRequest } from "next/server";
import { privateKeyToAccount } from "viem/accounts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ env: { environment: "development", alchemyApiKey: "test" } }));

import { authenticateRequest, generateAuthMessage } from "@/lib/auth";

const NOW = Date.UTC(2026, 0, 15, 12);
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const account = privateKeyToAccount(`0x${"11".repeat(32)}`);

const send = (payload: string) =>
  authenticateRequest(
    new NextRequest("https://app.example/api/profile", {
      method: "POST",
      headers: { "x-auth-payload": payload },
    }),
  );

/**
 * Signs the message for this timestamp, so that only the timestamp can be the
 * reason for a refusal. `json` is the timestamp as written in the header.
 */
async function sendSigned(timestamp: unknown, json = JSON.stringify(timestamp)) {
  const message = generateAuthMessage(account.address, timestamp as number);
  const signature = await account.signMessage({ message });
  const rest = JSON.stringify({ address: account.address, message, signature });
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
});

describe("authenticateRequest", () => {
  it.each([
    ["just signed", NOW],
    ["signed five minutes ago", NOW - 5 * MINUTE],
    ["signed on a device whose clock is a minute fast", NOW + MINUTE],
  ])("accepts a request %s", async (_name, timestamp) => {
    expect(await sendSigned(timestamp)).toEqual({ authenticated: true, address: account.address });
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
    const message = generateAuthMessage(account.address, NOW);
    const signature = await account.signMessage({ message });
    const payload = { address: account.address, message, signature, timestamp: NOW, [field]: value };
    expect(await send(JSON.stringify(payload))).toEqual({
      authenticated: false,
      error: "Invalid authentication format",
    });
  });

  it("refuses a timestamp other than the one that was signed", async () => {
    expect(await sendSigned(NOW - 1, String(NOW))).toEqual({
      authenticated: false,
      error: "Message format mismatch",
    });
  });
});
