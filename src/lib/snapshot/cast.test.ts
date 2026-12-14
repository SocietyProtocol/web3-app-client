import { describe, expect, it } from "vitest";
import {
  createWalletClient,
  custom,
  getAddress,
  hashTypedData,
  recoverTypedDataAddress,
  sha256,
  toHex,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  CastDeps,
  CastStep,
  castSnapshotVote,
} from "@/lib/snapshot/cast";
import { SnapshotSequencerError } from "@/lib/snapshot/sequencer";
import type { VoteEnvelope } from "@/lib/snapshot/types";
import {
  SNAPSHOT_DOMAIN,
  VOTE_TYPES_STRING,
  VOTE_TYPES_UINT32,
  VOTE_TYPE_HASHES,
  type SnapshotVoteTypedData,
} from "@/lib/snapshot/vote";

const voter = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const SPACE = "societyprotocol.eth";
const PROPOSAL_ID: Hex = `0x${"ab".repeat(32)}`;
const CIPHERTEXT: Hex = `0x03${"5c".repeat(150)}`;
const NOW_MS = 1_765_000_123_456;

type Call =
  | { kind: "ensureChain" }
  | { kind: "encrypt"; choice: number; proposalId: Hex }
  | { kind: "sign"; td: SnapshotVoteTypedData }
  | { kind: "post"; envelope: VoteEnvelope };

function fakeDeps(over: Partial<CastDeps> = {}) {
  const calls: Call[] = [];
  const steps: CastStep[] = [];
  const deps: CastDeps = {
    now: () => NOW_MS,
    ensureChain: async () => {
      calls.push({ kind: "ensureChain" });
    },
    encrypt: async (choice, proposalId) => {
      calls.push({ kind: "encrypt", choice, proposalId });
      return CIPHERTEXT;
    },
    signVoteTypedData: async (td) => {
      calls.push({ kind: "sign", td });
      return voter.signTypedData({
        domain: td.domain,
        types: td.types,
        primaryType: td.primaryType,
        message: { ...td.message, timestamp: BigInt(td.message.timestamp) },
      } as Parameters<typeof voter.signTypedData>[0]);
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
  voter: voter.address,
});

const typesHash = (types: unknown) =>
  sha256(toHex(JSON.stringify(types))).slice(2);

function postedEnvelope(calls: Call[]) {
  const post = calls.find((c) => c.kind === "post");
  if (!post || post.kind !== "post") throw new Error("no post");
  return post.envelope;
}

describe("castSnapshotVote", () => {
  it("signs a plain vote directly as E with uint32 types and posts it", async () => {
    const { deps, calls, steps } = fakeDeps();
    const res = await castSnapshotVote(baseInput(""), deps);

    expect(res).toEqual({ id: "0xreceipt", ipfs: "bafy-test", duplicate: false });
    expect(calls.map((c) => c.kind)).toEqual(["ensureChain", "sign", "post"]);
    expect(steps).toEqual(["switching", "signing", "submitting"]);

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
      "post",
    ]);
    expect(steps).toEqual(["switching", "encrypting", "signing", "submitting"]);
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

  it("puts checksummed E in the envelope address and message.from, and recovers E from the signature", async () => {
    const { deps, calls } = fakeDeps();
    // Lowercase input must still come out checksummed.
    await castSnapshotVote(
      { ...baseInput(""), voter: voter.address.toLowerCase() as Address },
      deps,
    );
    const env = postedEnvelope(calls);
    expect(env.address).toBe(getAddress(voter.address));
    expect(env.data.message.from).toBe(getAddress(voter.address));
    expect(env.data.message.timestamp).toBe(Math.floor(NOW_MS / 1000));

    const sign = calls.find((c) => c.kind === "sign");
    if (sign?.kind !== "sign") throw new Error("no sign call");
    expect(sign.td.domain).toEqual(SNAPSHOT_DOMAIN);
    expect(sign.td.primaryType).toBe("Vote");

    const recovered = await recoverTypedDataAddress({
      domain: env.data.domain,
      types: env.data.types,
      primaryType: "Vote",
      message: { ...env.data.message, timestamp: BigInt(env.data.message.timestamp) },
      signature: env.sig,
    } as Parameters<typeof recoverTypedDataAddress>[0]);
    expect(recovered).toBe(voter.address);
  });

  it("propagates a signature rejection without posting", async () => {
    const rejection = Object.assign(new Error("User rejected"), { code: 4001 });
    const { deps, calls, steps } = fakeDeps({
      signVoteTypedData: async () => {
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

  it("round-trips through viem walletClient eth_signTypedData_v4 for plain and shutter votes", async () => {
    for (const privacy of ["", "shutter"] as const) {
      let sentMethod: string | undefined;
      const walletClient = createWalletClient({
        account: voter.address,
        transport: custom({
          async request({ method, params }) {
            sentMethod = method;
            const [, payload] = params as [Address, string];
            const parsed = JSON.parse(payload) as {
              domain: Record<string, unknown>;
              types: Record<string, unknown>;
              primaryType: string;
              message: Record<string, unknown>;
            };
            const types = { ...parsed.types };
            delete types.EIP712Domain;
            return voter.signTypedData({
              domain: parsed.domain,
              types,
              primaryType: parsed.primaryType,
              message: parsed.message,
            } as Parameters<typeof voter.signTypedData>[0]);
          },
        }),
      });
      const { deps, calls } = fakeDeps({
        signVoteTypedData: async (td) => {
          calls.push({ kind: "sign", td });
          return walletClient.signTypedData({
            account: voter.address,
            domain: td.domain,
            types: td.types,
            primaryType: td.primaryType,
            message: { ...td.message, timestamp: BigInt(td.message.timestamp) },
          } as Parameters<typeof walletClient.signTypedData>[0]);
        },
      });
      await castSnapshotVote(baseInput(privacy), deps);
      expect(sentMethod).toBe("eth_signTypedData_v4");
      const env = postedEnvelope(calls);
      const recovered = await recoverTypedDataAddress({
        domain: env.data.domain,
        types: env.data.types,
        primaryType: "Vote",
        message: { ...env.data.message, timestamp: BigInt(env.data.message.timestamp) },
        signature: env.sig,
      } as Parameters<typeof recoverTypedDataAddress>[0]);
      expect(recovered).toBe(voter.address);
    }
  });
});
