import { describe, expect, it, vi } from "vitest";
import { UserRejectedRequestError } from "viem";
import type { VoteEnvelope } from "@/lib/snapshot/types";
import {
  SnapshotSequencerError,
  isDuplicateVote,
  isUserRejection,
  postVote,
  voteErrorMessage,
} from "./sequencer";

const SEQ = "https://seq.snapshot.invalid/";

const envelope = (reasonPad = ""): VoteEnvelope => ({
  address: "0x1111111111111111111111111111111111111111",
  sig: `0x${"ab".repeat(65)}${reasonPad}`,
  data: {
    domain: { name: "snapshot", version: "0.1.4" },
    types: {
      Vote: [
        { name: "from", type: "string" },
        { name: "space", type: "string" },
        { name: "timestamp", type: "uint64" },
        { name: "proposal", type: "string" },
        { name: "choice", type: "uint32" },
        { name: "reason", type: "string" },
        { name: "app", type: "string" },
        { name: "metadata", type: "string" },
      ],
    },
    message: {
      from: "0x1111111111111111111111111111111111111111",
      space: "societyprotocol.eth",
      timestamp: 1700000000,
      proposal: `0x${"cd".repeat(32)}`,
      choice: 1,
      reason: "",
      app: "society-outpost",
      metadata: "{}",
    },
  },
});

const jsonResponse = (status: number, body: unknown, statusText = "") =>
  new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { "Content-Type": "application/json" },
  });

const stubFetch = (res: Response) =>
  vi
    .fn<Parameters<typeof fetch>, ReturnType<typeof fetch>>()
    .mockResolvedValue(res);

const rejection = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error("expected rejection");
};

describe("postVote", () => {
  it("POSTs the JSON envelope to the sequencer URL exactly", async () => {
    const env = envelope();
    const fetchImpl = stubFetch(jsonResponse(200, { id: "0xreceipt" }));
    await postVote(SEQ, env, fetchImpl);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(SEQ);
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({
      Accept: "application/json",
      "Content-Type": "application/json",
    });
    expect(init?.body).toBe(JSON.stringify(env));
  });

  it("returns id and ipfs on 200", async () => {
    const fetchImpl = stubFetch(
      jsonResponse(200, { id: "0xreceipt", ipfs: "bafy-test", relayer: {} }),
    );
    await expect(postVote(SEQ, envelope(), fetchImpl)).resolves.toEqual({
      id: "0xreceipt",
      ipfs: "bafy-test",
    });
  });

  it("leaves ipfs out when the response has none", async () => {
    const fetchImpl = stubFetch(jsonResponse(200, { id: "0xreceipt" }));
    const out = await postVote(SEQ, envelope(), fetchImpl);
    expect(out).toEqual({ id: "0xreceipt" });
    expect("ipfs" in out).toBe(false);
  });

  it("uses globalThis.fetch when no fetchImpl is given", async () => {
    const fetchImpl = stubFetch(jsonResponse(200, { id: "0xg" }));
    vi.stubGlobal("fetch", fetchImpl);
    try {
      await expect(postVote(SEQ, envelope())).resolves.toEqual({ id: "0xg" });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("throws with error_description on a 400 client_error", async () => {
    const fetchImpl = stubFetch(
      jsonResponse(400, {
        error: "client_error",
        error_description: "no voting power",
      }),
    );
    const e = await rejection(postVote(SEQ, envelope(), fetchImpl));
    expect(e).toBeInstanceOf(SnapshotSequencerError);
    const err = e as SnapshotSequencerError;
    expect(err.status).toBe(400);
    expect(err.description).toBe("no voting power");
    expect(err.message).toBe("no voting power");
    expect(err.name).toBe("SnapshotSequencerError");
  });

  it("falls back to error when error_description is missing", async () => {
    const fetchImpl = stubFetch(jsonResponse(500, { error: "server_error" }));
    const err = (await rejection(
      postVote(SEQ, envelope(), fetchImpl),
    )) as SnapshotSequencerError;
    expect(err.status).toBe(500);
    expect(err.description).toBe("server_error");
  });

  it("uses HTTP <status> for a JSON body without error fields", async () => {
    const fetchImpl = stubFetch(jsonResponse(425, {}));
    const err = (await rejection(
      postVote(SEQ, envelope(), fetchImpl),
    )) as SnapshotSequencerError;
    expect(err.status).toBe(425);
    expect(err.description).toBe("HTTP 425");
  });

  it("keeps the 503 status", async () => {
    const fetchImpl = stubFetch(
      jsonResponse(503, { error: "service unavailable" }),
    );
    const err = (await rejection(
      postVote(SEQ, envelope(), fetchImpl),
    )) as SnapshotSequencerError;
    expect(err.status).toBe(503);
    expect(err.description).toBe("service unavailable");
  });

  it("uses statusText for a non-JSON body", async () => {
    const fetchImpl = stubFetch(
      new Response("<html>bad gateway</html>", {
        status: 502,
        statusText: "Bad Gateway",
      }),
    );
    const err = (await rejection(
      postVote(SEQ, envelope(), fetchImpl),
    )) as SnapshotSequencerError;
    expect(err.status).toBe(502);
    expect(err.description).toBe("Bad Gateway");
  });

  it("uses HTTP <status> for a non-JSON body with empty statusText", async () => {
    const fetchImpl = stubFetch(new Response("oops", { status: 500 }));
    const err = (await rejection(
      postVote(SEQ, envelope(), fetchImpl),
    )) as SnapshotSequencerError;
    expect(err.description).toBe("HTTP 500");
  });

  it("rejects an oversize body without fetching", async () => {
    const fetchImpl = stubFetch(jsonResponse(200, { id: "x" }));
    const big = envelope("00".repeat(50001));
    expect(JSON.stringify(big).length).toBeGreaterThan(100000);
    const err = (await rejection(
      postVote(SEQ, big, fetchImpl),
    )) as SnapshotSequencerError;
    expect(err).toBeInstanceOf(SnapshotSequencerError);
    expect(err.status).toBe(0);
    expect(err.description).toBe("too large");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("voteErrorMessage", () => {
  const appVersion =
    "This app version can't vote right now. Vote on Snapshot instead.";
  const descriptionCases: [string, string][] = [
    [
      "no voting power",
      "Your Society account had no voting power at this proposal's snapshot.",
    ],
    ["not in voting window", "Voting is not open for this proposal."],
    [
      "wrong timestamp",
      "Snapshot rejected the vote time. Check your device clock.",
    ],
    [
      "signature validation failed",
      "Snapshot could not verify the signature. Vote on Snapshot instead.",
    ],
    ["already voted at later time", "A newer vote is already recorded."],
    ["wrong types", appVersion],
    ["wrong domain", appVersion],
    ["wrong envelope format", appVersion],
    ["unknown proposal", "Proposal not found on Snapshot."],
    ["unknown space", "Proposal not found on Snapshot."],
  ];

  it.each(descriptionCases)("maps %j", (description, message) => {
    expect(voteErrorMessage(new SnapshotSequencerError(400, description))).toBe(
      message,
    );
  });

  it("maps 425 and 503 by status", () => {
    expect(voteErrorMessage(new SnapshotSequencerError(425, "HTTP 425"))).toBe(
      "Your vote is already being processed.",
    );
    expect(voteErrorMessage(new SnapshotSequencerError(503, "whatever"))).toBe(
      "Snapshot is updating. Try again shortly.",
    );
  });

  it("prefers a description match over the status", () => {
    expect(
      voteErrorMessage(new SnapshotSequencerError(503, "no voting power")),
    ).toBe(
      "Your Society account had no voting power at this proposal's snapshot.",
    );
  });

  it("matches descriptions exactly", () => {
    expect(
      voteErrorMessage(new SnapshotSequencerError(400, "No voting power")),
    ).toBe("Couldn't submit the vote. Try again.");
    expect(
      voteErrorMessage(new SnapshotSequencerError(400, "toString")),
    ).toBe("Couldn't submit the vote. Try again.");
  });

  it("maps user rejections to Signature cancelled.", () => {
    expect(
      voteErrorMessage(new UserRejectedRequestError(new Error("x"))),
    ).toBe("Signature cancelled.");
    expect(voteErrorMessage({ cause: { cause: { code: 4001 } } })).toBe(
      "Signature cancelled.",
    );
    expect(voteErrorMessage({ code: 4001 })).toBe("Signature cancelled.");
    expect(
      voteErrorMessage(
        new Error("wrapped", {
          cause: new UserRejectedRequestError(new Error("x")),
        }),
      ),
    ).toBe("Signature cancelled.");
    expect(
      voteErrorMessage({ name: "UserRejectedRequestError", message: "no" }),
    ).toBe("Signature cancelled.");
  });

  it("falls back for anything else", () => {
    const fallback = "Couldn't submit the vote. Try again.";
    expect(voteErrorMessage(new SnapshotSequencerError(500, "boom"))).toBe(
      fallback,
    );
    expect(voteErrorMessage(new SnapshotSequencerError(0, "too large"))).toBe(
      fallback,
    );
    expect(voteErrorMessage(new Error("network"))).toBe(fallback);
    expect(voteErrorMessage(undefined)).toBe(fallback);
    expect(voteErrorMessage(null)).toBe(fallback);
    expect(voteErrorMessage("string error")).toBe(fallback);
    expect(voteErrorMessage({ code: 4100 })).toBe(fallback);
  });
});

describe("isUserRejection", () => {
  it("walks at most ten levels of cause", () => {
    const nest = (levels: number): unknown => {
      let e: unknown = { code: 4001 };
      for (let i = 0; i < levels; i++) e = { cause: e };
      return e;
    };
    expect(isUserRejection(nest(9))).toBe(true);
    expect(isUserRejection(nest(20))).toBe(false);
  });

  it("handles a self-referencing cause without looping", () => {
    const e: { cause?: unknown } = {};
    e.cause = e;
    expect(isUserRejection(e)).toBe(false);
  });
});

describe("isDuplicateVote", () => {
  it("is true only for a sequencer duplicate message", () => {
    expect(
      isDuplicateVote(new SnapshotSequencerError(400, "duplicate message")),
    ).toBe(true);
    expect(
      isDuplicateVote(new SnapshotSequencerError(400, "no voting power")),
    ).toBe(false);
    expect(isDuplicateVote(new Error("duplicate message"))).toBe(false);
    expect(isDuplicateVote({ description: "duplicate message" })).toBe(false);
    expect(isDuplicateVote(undefined)).toBe(false);
  });
});
