import { describe, expect, it } from "vitest";
import {
  decodeAbiParameters,
  getAddress,
  hashTypedData,
  recoverAddress,
  sha256,
  slice,
  toHex,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  EIP6492_MAGIC,
  type LightAccountTypedData,
} from "@/lib/light-account-signature";
import { lightAccountAddress } from "@/lib/smart-account";
import {
  CastDeps,
  CastStep,
  VoteSignatureRejected,
  castSnapshotVote,
} from "@/lib/snapshot/cast";
import { SnapshotSequencerError } from "@/lib/snapshot/sequencer";
import type { VoteEnvelope } from "@/lib/snapshot/types";
import {
  VOTE_TYPES_STRING,
  VOTE_TYPES_UINT32,
  VOTE_TYPE_HASHES,
  buildVoteTypedData,
  voteDigest,
} from "@/lib/snapshot/vote";

const owner = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const otherOwner = privateKeyToAccount(
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
);
const S = lightAccountAddress(owner.address);
const SPACE = "societyprotocol.eth";
const PROPOSAL_ID: Hex = `0x${"ab".repeat(32)}`;
const CIPHERTEXT: Hex = `0x03${"5c".repeat(150)}`;
const NOW_MS = 1_765_000_123_456;
const CHAIN_ID = 11155111;

type Call =
  | { kind: "ensureChain" }
  | { kind: "encrypt"; choice: number; proposalId: Hex }
  | { kind: "sign"; td: LightAccountTypedData }
  | { kind: "verify"; address: Address; hash: Hex; signature: Hex }
  | { kind: "post"; envelope: VoteEnvelope };

/** Undo the EIP-6492 wrap and the 0x00 type byte, then recover the owner. */
async function recoverOwner(td: LightAccountTypedData, signature: Hex) {
  const body = slice(signature, 0, (signature.length - 2) / 2 - 32);
  const [, , inner] = decodeAbiParameters(
    [{ type: "address" }, { type: "bytes" }, { type: "bytes" }],
    body,
  );
  return recoverAddress({ hash: hashTypedData(td), signature: slice(inner, 1) });
}

function fakeDeps(over: Partial<CastDeps> = {}) {
  const calls: Call[] = [];
  const steps: CastStep[] = [];
  let lastTd: LightAccountTypedData | undefined;
  const deps: CastDeps = {
    now: () => NOW_MS,
    ensureChain: async () => {
      calls.push({ kind: "ensureChain" });
    },
    encrypt: async (choice, proposalId) => {
      calls.push({ kind: "encrypt", choice, proposalId });
      return CIPHERTEXT;
    },
    signOwnerTypedData: async (td) => {
      calls.push({ kind: "sign", td });
      lastTd = td;
      return owner.signTypedData(td);
    },
    verifyHash: async (a) => {
      calls.push({ kind: "verify", ...a });
      if (!lastTd) return false;
      // The digest the owner signed must be the vote digest being checked.
      const signedDigest = slice(lastTd.message.message, 0, 32);
      if (signedDigest !== a.hash) return false;
      return (await recoverOwner(lastTd, a.signature)) === owner.address;
    },
    post: async (envelope) => {
      calls.push({ kind: "post", envelope });
      return { id: "0xreceipt", ipfs: "bafy-test" };
    },
    onStep: (s) => steps.push(s),
    ...over,
  };
  return { deps, calls, steps };
}

const baseInput = (privacy: string) => ({
  space: SPACE,
  proposal: { id: PROPOSAL_ID, privacy },
  choice: 1,
  voter: S,
  owner: owner.address,
  chainId: CHAIN_ID,
});

const typesHash = (types: unknown) =>
  sha256(toHex(JSON.stringify(types))).slice(2);

function postedEnvelope(calls: Call[]) {
  const post = calls.find((c) => c.kind === "post");
  if (!post || post.kind !== "post") throw new Error("no post");
  return post.envelope;
}

describe("castSnapshotVote", () => {
  it("signs a plain vote with uint32 types and posts it", async () => {
    const { deps, calls, steps } = fakeDeps();
    const res = await castSnapshotVote(baseInput(""), deps);

    expect(res).toEqual({ id: "0xreceipt", ipfs: "bafy-test", duplicate: false });
    expect(calls.map((c) => c.kind)).toEqual([
      "ensureChain",
      "sign",
      "verify",
      "post",
    ]);
    expect(steps).toEqual(["switching", "signing", "verifying", "submitting"]);

    const env = postedEnvelope(calls);
    expect(env.data.types).toEqual(VOTE_TYPES_UINT32);
    expect(typesHash(env.data.types)).toBe(VOTE_TYPE_HASHES.uint32);
    expect(env.data.message.choice).toBe(1);
    expect(env.data.message.reason).toBe("");
    expect(env.data.message.space).toBe(SPACE);
    expect(env.data.message.proposal).toBe(PROPOSAL_ID);
  });

  it("treats privacy 'none' like a plain vote", async () => {
    const { deps, calls } = fakeDeps();
    await castSnapshotVote(baseInput("none"), deps);
    expect(calls.some((c) => c.kind === "encrypt")).toBe(false);
    expect(postedEnvelope(calls).data.message.choice).toBe(1);
  });

  it("encrypts shutter choices and uses string types", async () => {
    const { deps, calls, steps } = fakeDeps();
    await castSnapshotVote(baseInput("shutter"), deps);

    expect(calls.map((c) => c.kind)).toEqual([
      "ensureChain",
      "encrypt",
      "sign",
      "verify",
      "post",
    ]);
    expect(steps).toEqual([
      "switching",
      "encrypting",
      "signing",
      "verifying",
      "submitting",
    ]);
    expect(calls[1]).toEqual({
      kind: "encrypt",
      choice: 1,
      proposalId: PROPOSAL_ID,
    });

    const env = postedEnvelope(calls);
    expect(env.data.types).toEqual(VOTE_TYPES_STRING);
    expect(typesHash(env.data.types)).toBe(VOTE_TYPE_HASHES.string);
    expect(env.data.message.choice).toBe(CIPHERTEXT);
  });

  it("puts S in the envelope address and message.from, wraps the signature in 6492", async () => {
    const { deps, calls } = fakeDeps();
    // Lowercase input must still come out checksummed.
    await castSnapshotVote(
      { ...baseInput(""), voter: S.toLowerCase() as Address },
      deps,
    );
    const env = postedEnvelope(calls);
    expect(env.address).toBe(getAddress(S));
    expect(env.data.message.from).toBe(getAddress(S));
    expect(env.sig.endsWith(EIP6492_MAGIC.slice(2))).toBe(true);
    expect(env.data.message.timestamp).toBe(Math.floor(NOW_MS / 1000));
  });

  it("signs the vote digest under the LightAccount domain of S on the app chain", async () => {
    const { deps, calls } = fakeDeps();
    await castSnapshotVote(baseInput(""), deps);

    const env = postedEnvelope(calls);
    const digest = voteDigest(
      buildVoteTypedData({
        from: S,
        space: SPACE,
        proposal: PROPOSAL_ID,
        choice: 1,
        timestamp: Math.floor(NOW_MS / 1000),
      }),
    );
    const sign = calls.find((c) => c.kind === "sign");
    const verify = calls.find((c) => c.kind === "verify");
    if (sign?.kind !== "sign" || verify?.kind !== "verify") throw new Error();

    expect(sign.td.domain).toEqual({
      name: "LightAccount",
      version: "2",
      chainId: CHAIN_ID,
      verifyingContract: getAddress(S),
    });
    expect(sign.td.primaryType).toBe("LightAccountMessage");
    expect(verify).toEqual({
      kind: "verify",
      address: getAddress(S),
      hash: digest,
      signature: env.sig,
    });
    expect(await recoverOwner(sign.td, env.sig)).toBe(owner.address);
  });

  it("throws VoteSignatureRejected and does not post when verifyHash is false", async () => {
    const { deps, calls } = fakeDeps({ verifyHash: async () => false });
    const err = await castSnapshotVote(baseInput(""), deps).catch((e) => e);
    expect(err).toBeInstanceOf(VoteSignatureRejected);
    expect(err.name).toBe("VoteSignatureRejected");
    expect(err.message).toBe("This wallet can't sign for your Society account.");
    expect(calls.some((c) => c.kind === "post")).toBe(false);
  });

  it("propagates a signature rejection without verifying or posting", async () => {
    const rejection = Object.assign(new Error("User rejected"), { code: 4001 });
    const { deps, calls, steps } = fakeDeps({
      signOwnerTypedData: async () => {
        throw rejection;
      },
    });
    await expect(castSnapshotVote(baseInput(""), deps)).rejects.toBe(rejection);
    expect(calls.map((c) => c.kind)).toEqual(["ensureChain"]);
    expect(steps).toEqual(["switching", "signing"]);
  });

  it("stops before signing when the chain switch fails", async () => {
    const { deps, calls } = fakeDeps({
      ensureChain: async () => {
        throw new Error("switch rejected");
      },
    });
    await expect(castSnapshotVote(baseInput("shutter"), deps)).rejects.toThrow(
      "switch rejected",
    );
    expect(calls).toEqual([]);
  });

  it("rejects a voter that is not the owner's Light Account before any wallet call", async () => {
    const { deps, calls, steps } = fakeDeps();
    const err = await castSnapshotVote(
      { ...baseInput(""), owner: otherOwner.address },
      deps,
    ).catch((e) => e);
    expect(err).toBeInstanceOf(VoteSignatureRejected);
    expect(calls).toEqual([]);
    expect(steps).toEqual([]);
  });

  it("returns a duplicate message as success with the vote digest as id", async () => {
    const { deps, calls } = fakeDeps({
      post: async (envelope) => {
        calls.push({ kind: "post", envelope });
        throw new SnapshotSequencerError(400, "duplicate message");
      },
    });
    const res = await castSnapshotVote(baseInput(""), deps);
    const env = postedEnvelope(calls);
    const digest = hashTypedData({
      domain: env.data.domain,
      types: env.data.types,
      primaryType: "Vote",
      message: { ...env.data.message, timestamp: BigInt(env.data.message.timestamp) },
    });
    expect(res).toEqual({ id: digest, duplicate: true });
  });

  it("propagates other sequencer errors", async () => {
    const error = new SnapshotSequencerError(400, "no voting power");
    const { deps } = fakeDeps({
      post: async () => {
        throw error;
      },
    });
    await expect(castSnapshotVote(baseInput(""), deps)).rejects.toBe(error);
  });

  it("does not check the voting window locally", async () => {
    // A clock far outside any window still reaches the sequencer.
    const { deps, calls } = fakeDeps({ now: () => 0 });
    await castSnapshotVote(baseInput(""), deps);
    expect(postedEnvelope(calls).data.message.timestamp).toBe(0);
  });

  it("works without an onStep callback", async () => {
    const { deps } = fakeDeps({ onStep: undefined });
    await expect(castSnapshotVote(baseInput(""), deps)).resolves.toMatchObject({
      duplicate: false,
    });
  });
});
