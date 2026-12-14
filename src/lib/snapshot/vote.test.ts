import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  concatHex,
  encodeAbiParameters,
  getAddress,
  hashTypedData,
  keccak256,
  toHex,
  type Address,
  type Hex,
} from "viem";
import {
  SNAPSHOT_APP,
  SNAPSHOT_DOMAIN,
  VOTE_TYPES_STRING,
  VOTE_TYPES_UINT32,
  VOTE_TYPES_UINT32_ARRAY,
  VOTE_TYPE_HASHES,
  buildVoteTypedData,
  voteDigest,
  voteEnvelope,
} from "@/lib/snapshot/vote";

const sha256 = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");

const FROM = "0x000000000000000000000000000000000000dEaD" as Address;
const PROPOSAL = ("0x" + "11".repeat(32)) as Hex;
const BASE = { from: FROM, space: "e2e-society.eth", proposal: PROPOSAL, choice: 1, timestamp: 1700000000 };
// voteDigest(buildVoteTypedData(BASE)), computed once and pinned.
const GOLDEN_DIGEST = "0x03d8770e67e705187bc1c8bb6738dde1fdf0839614e93747586e9379a6204520";

describe("vote type constants", () => {
  it("hash to the sequencer's allow-listed type hashes", () => {
    expect(sha256(VOTE_TYPES_UINT32)).toBe(VOTE_TYPE_HASHES.uint32);
    expect(sha256(VOTE_TYPES_UINT32_ARRAY)).toBe(VOTE_TYPE_HASHES.array);
    expect(sha256(VOTE_TYPES_STRING)).toBe(VOTE_TYPE_HASHES.string);
  });

  it("only define Vote with plain {name, type} fields in sequencer order", () => {
    const order = ["from", "space", "timestamp", "proposal", "choice", "reason", "app", "metadata"];
    for (const t of [VOTE_TYPES_UINT32, VOTE_TYPES_UINT32_ARRAY, VOTE_TYPES_STRING]) {
      expect(Object.keys(t)).toEqual(["Vote"]);
      expect(t.Vote.map((f) => f.name)).toEqual(order);
      for (const f of t.Vote) expect(Object.keys(f)).toEqual(["name", "type"]);
      expect(t.Vote[0].type).toBe("string");
      expect(t.Vote[2].type).toBe("uint64");
    }
    expect(VOTE_TYPES_UINT32.Vote[4].type).toBe("uint32");
    expect(VOTE_TYPES_UINT32_ARRAY.Vote[4].type).toBe("uint32[]");
    expect(VOTE_TYPES_STRING.Vote[4].type).toBe("string");
  });

  it("domain has no chainId", () => {
    expect(SNAPSHOT_DOMAIN).toEqual({ name: "snapshot", version: "0.1.4" });
    expect("chainId" in SNAPSHOT_DOMAIN).toBe(false);
  });

  it("app name fits the sequencer's 24 char limit", () => {
    expect(SNAPSHOT_APP).toBe("society-outpost");
    expect(SNAPSHOT_APP.length).toBeLessThanOrEqual(24);
  });
});

describe("buildVoteTypedData", () => {
  it("builds the message with keys in sequencer order and fixed fields", () => {
    const t = buildVoteTypedData({ ...BASE, from: FROM.toLowerCase() as Address });
    expect(Object.keys(t.message)).toEqual([
      "from",
      "space",
      "timestamp",
      "proposal",
      "choice",
      "reason",
      "app",
      "metadata",
    ]);
    expect(t.message.from).toBe(getAddress(FROM));
    expect(t.message.from).toBe("0x000000000000000000000000000000000000dEaD");
    expect(t.message.reason).toBe("");
    expect(t.message.metadata).toBe("{}");
    expect(t.message.app).toBe(SNAPSHOT_APP);
    expect(t.message.space).toBe("e2e-society.eth");
    expect(t.message.proposal).toBe(PROPOSAL);
    expect(t.message.timestamp).toBe(1700000000);
    expect(t.primaryType).toBe("Vote");
    expect(t.domain).toBe(SNAPSHOT_DOMAIN);
  });

  it("uses uint32 types for a numeric choice", () => {
    const t = buildVoteTypedData({ ...BASE, choice: 3 });
    expect(t.types).toBe(VOTE_TYPES_UINT32);
    expect(t.message.choice).toBe(3);
  });

  it("uses string types for a 0x hex choice (shutter)", () => {
    const enc = ("0x" + "ab".repeat(150)) as Hex;
    const t = buildVoteTypedData({ ...BASE, choice: enc });
    expect(t.types).toBe(VOTE_TYPES_STRING);
    expect(t.message.choice).toBe(enc);
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])("rejects numeric choice %s", (choice) => {
    expect(() => buildVoteTypedData({ ...BASE, choice })).toThrow(/choice/);
  });

  it.each(["abc", "1", "0xzz", ""])("rejects non-hex string choice %j", (choice) => {
    expect(() => buildVoteTypedData({ ...BASE, choice: choice as Hex })).toThrow(/choice/);
  });

  it.each(["", " ", "e2e society.eth", "e2e-society.eth\n", "\te2e-society.eth"])(
    "rejects space %j",
    (space) => {
      expect(() => buildVoteTypedData({ ...BASE, space })).toThrow(/space/);
    },
  );

  it.each(["", "0x11 22", " 0x11"])("rejects proposal %j", (proposal) => {
    expect(() => buildVoteTypedData({ ...BASE, proposal })).toThrow(/proposal/);
  });

  it.each([1700000000.5, Number.NaN, Number.POSITIVE_INFINITY])("rejects timestamp %s", (timestamp) => {
    expect(() => buildVoteTypedData({ ...BASE, timestamp })).toThrow(/timestamp/);
  });

  it("rejects an invalid from address", () => {
    expect(() => buildVoteTypedData({ ...BASE, from: "0x1234" as Address })).toThrow();
  });

  it("does not check the voting window (old or future timestamps pass)", () => {
    expect(() => buildVoteTypedData({ ...BASE, timestamp: 0 })).not.toThrow();
    expect(() => buildVoteTypedData({ ...BASE, timestamp: 4102444800 })).not.toThrow();
  });
});

describe("voteDigest", () => {
  it("matches the pinned golden digest", () => {
    expect(voteDigest(buildVoteTypedData(BASE))).toBe(GOLDEN_DIGEST);
  });

  it("matches viem hashTypedData computed independently", () => {
    const expected = hashTypedData({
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
      primaryType: "Vote",
      message: {
        from: "0x000000000000000000000000000000000000dEaD",
        space: "e2e-society.eth",
        timestamp: BigInt(1700000000),
        proposal: PROPOSAL,
        choice: 1,
        reason: "",
        app: "society-outpost",
        metadata: "{}",
      },
    });
    expect(voteDigest(buildVoteTypedData(BASE))).toBe(expected);
  });

  it("matches a hand-rolled EIP-712 encoding", () => {
    const k = (s: string) => keccak256(toHex(s));
    const domainSep = keccak256(
      encodeAbiParameters(
        [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }],
        [k("EIP712Domain(string name,string version)"), k("snapshot"), k("0.1.4")],
      ),
    );
    const typeHash = k(
      "Vote(string from,string space,uint64 timestamp,string proposal,uint32 choice,string reason,string app,string metadata)",
    );
    const structHash = keccak256(
      encodeAbiParameters(
        [
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "uint64" },
          { type: "bytes32" },
          { type: "uint32" },
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "bytes32" },
        ],
        [
          typeHash,
          k("0x000000000000000000000000000000000000dEaD"),
          k("e2e-society.eth"),
          BigInt(1700000000),
          k(PROPOSAL),
          1,
          k(""),
          k("society-outpost"),
          k("{}"),
        ],
      ),
    );
    expect(keccak256(concatHex(["0x1901", domainSep, structHash]))).toBe(GOLDEN_DIGEST);
  });

  it("hashes a string choice with the string Vote type", () => {
    const enc = ("0x" + "cd".repeat(100)) as Hex;
    const t = buildVoteTypedData({ ...BASE, choice: enc });
    const expected = hashTypedData({
      domain: SNAPSHOT_DOMAIN,
      types: VOTE_TYPES_STRING,
      primaryType: "Vote",
      message: { ...t.message, choice: enc, timestamp: BigInt(BASE.timestamp) },
    });
    expect(voteDigest(t)).toBe(expected);
    expect(voteDigest(t)).not.toBe(GOLDEN_DIGEST);
  });

  it("changes with timestamp, choice, space and from", () => {
    const d = voteDigest(buildVoteTypedData(BASE));
    expect(voteDigest(buildVoteTypedData({ ...BASE, timestamp: BASE.timestamp + 1 }))).not.toBe(d);
    expect(voteDigest(buildVoteTypedData({ ...BASE, choice: 2 }))).not.toBe(d);
    expect(voteDigest(buildVoteTypedData({ ...BASE, space: "other.eth" }))).not.toBe(d);
    expect(
      voteDigest(buildVoteTypedData({ ...BASE, from: "0x000000000000000000000000000000000000bEEF" })),
    ).not.toBe(d);
  });

  it("does not mutate the typed data", () => {
    const t = buildVoteTypedData(BASE);
    voteDigest(t);
    expect(typeof t.message.timestamp).toBe("number");
  });
});

describe("voteEnvelope", () => {
  const sig = ("0x" + "aa".repeat(66)) as Hex;

  it("has exactly address, sig, data with domain, types, message", () => {
    const t = buildVoteTypedData(BASE);
    const env = voteEnvelope(FROM.toLowerCase() as Address, sig, t);
    expect(Object.keys(env)).toEqual(["address", "sig", "data"]);
    expect(Object.keys(env.data)).toEqual(["domain", "types", "message"]);
    expect(env.address).toBe(getAddress(FROM));
    expect(env.address).toBe(env.data.message.from);
    expect(env.sig).toBe(sig);
    expect(env.data.domain).toEqual({ name: "snapshot", version: "0.1.4" });
    expect("chainId" in env.data.domain).toBe(false);
    expect(Object.keys(env.data.types)).toEqual(["Vote"]);
    expect("EIP712Domain" in env.data.types).toBe(false);
    expect("primaryType" in env.data).toBe(false);
    expect("primaryType" in env).toBe(false);
  });

  it("serializes with a numeric timestamp and allow-listed types hash", () => {
    const env = voteEnvelope(FROM, sig, buildVoteTypedData(BASE));
    const json = JSON.stringify(env);
    expect(json).toContain('"timestamp":1700000000');
    const back = JSON.parse(json) as typeof env;
    expect(typeof back.data.message.timestamp).toBe("number");
    expect(back.data.message.timestamp).toBe(1700000000);
    expect(back).toEqual(env);
    expect(sha256(back.data.types)).toBe(VOTE_TYPE_HASHES.uint32);
  });

  it("uses string types for an encrypted choice", () => {
    const enc = ("0x" + "ab".repeat(150)) as Hex;
    const env = voteEnvelope(FROM, sig, buildVoteTypedData({ ...BASE, choice: enc }));
    expect(sha256(env.data.types)).toBe(VOTE_TYPE_HASHES.string);
    expect(env.data.message.choice).toBe(enc);
  });

  it("rejects an invalid address", () => {
    expect(() => voteEnvelope("0xnope" as Address, sig, buildVoteTypedData(BASE))).toThrow();
  });
});
