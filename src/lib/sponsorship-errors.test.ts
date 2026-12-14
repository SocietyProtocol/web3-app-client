import { describe, expect, it } from "vitest";
import {
  BaseError,
  ContractFunctionRevertedError,
  ExecutionRevertedError,
  HttpRequestError,
  RpcRequestError,
  TimeoutError,
  UserRejectedRequestError,
} from "viem";
import {
  SponsorshipUnavailableError,
  isContractRevert,
  isUserRejection,
  sponsorshipIsUnavailable,
} from "@/lib/sponsorship-errors";

const rpcError = (details: string) =>
  new BaseError("RPC Request failed.", { details });

describe("isUserRejection", () => {
  it("matches wallet rejections, however they are wrapped", () => {
    expect(isUserRejection(new Error("User rejected the request."))).toBe(true);
    expect(
      isUserRejection(
        new Error("MetaMask Tx Signature: User denied transaction signature."),
      ),
    ).toBe(true);
    expect(
      isUserRejection(new UserRejectedRequestError(new Error("nope"))),
    ).toBe(true);
    expect(
      isUserRejection(
        Object.assign(new Error("wrapped"), { cause: { code: 4001 } }),
      ),
    ).toBe(true);
    expect(isUserRejection("User rejected the request")).toBe(true);
  });

  it("ignores sponsorship refusals and non-rejection values", () => {
    expect(isUserRejection(rpcError("Too many sponsorship requests"))).toBe(
      false,
    );
    for (const message of [
      "Daily sponsored profile limit reached",
      "Sponsored profile limit reached, try again in a few minutes",
    ]) {
      expect(isUserRejection(rpcError(message))).toBe(false);
      expect(
        isUserRejection(new Error("wrapped", { cause: rpcError(message) })),
      ).toBe(false);
    }
    expect(isUserRejection(undefined)).toBe(false);
    expect(isUserRejection(42)).toBe(false);
  });
});

describe("isContractRevert", () => {
  it("matches contract reverts reported by viem or the node", () => {
    const reverted = new ContractFunctionRevertedError({
      abi: [],
      functionName: "createProfile",
      message: "ProfileAlreadyExists",
    });
    const executionReverted = new ExecutionRevertedError({
      message: "execution reverted",
    });

    expect(isContractRevert(reverted)).toBe(true);
    expect(isContractRevert(executionReverted)).toBe(true);
    expect(
      isContractRevert(new BaseError("simulation failed", { cause: reverted })),
    ).toBe(true);
    expect(isContractRevert(new Error("execution reverted"))).toBe(true);
    expect(isContractRevert(rpcError("execution reverted"))).toBe(true);
  });

  it("does not match transport, HTTP, timeout, or unknown errors", () => {
    expect(
      isContractRevert(
        new HttpRequestError({ url: "https://rpc.example", status: 503 }),
      ),
    ).toBe(false);
    expect(
      isContractRevert(
        new BaseError("simulation failed", {
          cause: new TimeoutError({ body: {}, url: "https://rpc.example" }),
        }),
      ),
    ).toBe(false);
    expect(isContractRevert(new Error("fetch failed"))).toBe(false);
    expect(isContractRevert(undefined)).toBe(false);
  });
});

describe("SponsorshipUnavailableError and sponsorshipIsUnavailable", () => {
  const before = { signatureRequested: false };
  const after = { signatureRequested: true };

  it("carries the refusal as the cause", () => {
    const cause = rpcError("Too many sponsorship requests");
    const error = new SponsorshipUnavailableError(cause);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("SponsorshipUnavailableError");
    expect(error.message).toBe("Free gas is unavailable right now");
    expect(error.cause).toBe(cause);
  });

  it.each([
    ["rate limit", rpcError("Too many sponsorship requests")],
    [
      "daily profile update limit",
      rpcError("Daily sponsored profile update limit reached"),
    ],
    ["daily invite limit", rpcError("Daily sponsored invite limit reached")],
    [
      "daily per-IP profile limit",
      rpcError("Daily sponsored profile limit reached"),
    ],
    ["unconfigured sponsorship", rpcError("Sponsorship is not configured")],
    ["network failure", new TypeError("Failed to fetch")],
    [
      "explicit SponsorshipUnavailableError",
      new SponsorshipUnavailableError(new Error("relay busy")),
    ],
  ])("falls back on %s before the signature", (_, error) => {
    expect(sponsorshipIsUnavailable(error, before)).toBe(true);
  });

  it("falls back on RPC refusals wrapped by viem before signature only", () => {
    const refused = new RpcRequestError({
      body: { method: "eth_call" },
      error: { code: -32005, message: "Daily sponsored profile limit reached" },
      url: "/api/relay",
    });
    const wrapped = new BaseError("Sponsorship refused.", { cause: refused });
    expect(sponsorshipIsUnavailable(wrapped, before)).toBe(true);
    expect(sponsorshipIsUnavailable(wrapped, after)).toBe(false);
  });

  it("never falls back once the wallet was asked to sign", () => {
    expect(
      sponsorshipIsUnavailable(
        new SponsorshipUnavailableError(new Error("late")),
        after,
      ),
    ).toBe(false);
    expect(
      sponsorshipIsUnavailable(rpcError("Too many requests"), after),
    ).toBe(false);
  });

  it("never falls back on a wallet rejection", () => {
    const rejected = new Error("User rejected the request.");
    expect(sponsorshipIsUnavailable(rejected, before)).toBe(false);
    expect(sponsorshipIsUnavailable(rejected, after)).toBe(false);
  });
});
