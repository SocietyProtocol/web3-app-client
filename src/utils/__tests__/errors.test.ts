import { describe, expect, it } from "vitest";
import {
  CallExecutionError,
  ExecutionRevertedError,
  HttpRequestError,
  RpcRequestError,
  toFunctionSelector,
} from "viem";
import { ResponseError } from "@/errors/ResponseError";
import { parseErrorMessage, withDecodedRevert } from "@/utils/errors";
import { SocietyProtocolBadgesABI } from "@/abis/SocietyProtocolBadges";
import { SponsorshipUnavailableError } from "@/lib/sponsorship-errors";

describe("parseErrorMessage", () => {
  it("keeps our own API rate limit message", () => {
    const error = new ResponseError(
      "Rate limit exceeded. Please try again at 10:00:00",
      429,
      "Too Many Requests",
      {},
    );
    expect(parseErrorMessage(error)).toBe(
      "Rate limit exceeded. Please try again at 10:00:00",
    );
  });

  it("returns SponsorshipUnavailableError's message", () => {
    expect(
      parseErrorMessage(new SponsorshipUnavailableError(new Error("refused"))),
    ).toBe("Free gas is unavailable right now");
  });

  it("leaves plain errors alone", () => {
    expect(parseErrorMessage(new Error("Something else"))).toBe("Something else");
  });
});

describe("withDecodedRevert", () => {
  const createProfile = {
    abi: SocietyProtocolBadgesABI,
    functionName: "createProfile",
    args: ["ipfs://profile"],
  };

  // What wagmi's wait for a receipt throws for a reverted transaction: it
  // replays the call without an ABI, and the node answers with the raw data.
  function replayedRevert(data: `0x${string}`) {
    const rpc = new RpcRequestError({
      body: { method: "eth_call" },
      error: { code: 3, message: `execution reverted: custom error ${data}`, data },
      url: "http://localhost",
    });
    return new CallExecutionError(
      new ExecutionRevertedError({ cause: rpc, message: rpc.details }),
      {},
    );
  }

  it("names an on-chain revert with the app's message for that contract error", () => {
    const error = replayedRevert(toFunctionSelector("ProfileAlreadyExists()"));
    expect(parseErrorMessage(error, "Transaction failed")).toMatch(/custom error 0x/);

    expect(parseErrorMessage(withDecodedRevert(error, createProfile), "Transaction failed")).toBe(
      "Profile already exists",
    );
  });

  it("leaves revert data the ABI does not know, and other errors, as they were", () => {
    const unknown = replayedRevert("0xdeadbeef");
    expect(withDecodedRevert(unknown, createProfile)).toBe(unknown);

    const other = new HttpRequestError({ url: "/api/graphql", status: 500 });
    expect(withDecodedRevert(other, createProfile)).toBe(other);

    const plain = new Error("unknown reason");
    expect(withDecodedRevert(plain, createProfile)).toBe(plain);
  });
});
