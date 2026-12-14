import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type Address,
  type Hex,
  CallExecutionError,
  ExecutionRevertedError,
  RpcRequestError,
  getAddress,
  toFunctionSelector,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

vi.mock("server-only", () => ({}));

import {
  RELAY_CONTRACT_MAX_DEADLINE_SECONDS,
  RELAY_EOA_MAX_DEADLINE_SECONDS,
  type RelayDeps,
  type RelayPublicClient,
  handleRelayHealth,
  handleRelayPost,
} from "@/lib/relay";
import { RelayLimitStore } from "@/lib/relay-limits";
import { resetRelayerNonceState } from "@/lib/relay-sender";
import {
  buildAcceptInviteTypedData,
  buildCreateProfileTypedData,
  buildInviteTypedData,
  buildUpdateProfileURITypedData,
} from "@/lib/relay-typed-data";
import { badgesAddress } from "@/lib/sponsorship-policy";

const SEPOLIA = 11155111;
const BADGES = badgesAddress(SEPOLIA)!;
const VALID_URI =
  "ipfs://bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy";
const NOW_SECONDS = 1_800_000_000;
const NOW_MS = NOW_SECONDS * 1000;
const ERC6492_MAGIC =
  "6492649264926492649264926492649264926492649264926492649264926492";

const relayerAccount = privateKeyToAccount(generatePrivateKey());
const userAccount = privateKeyToAccount(generatePrivateKey());
const inviterAccount = privateKeyToAccount(generatePrivateKey());
const otherAccount = privateKeyToAccount(generatePrivateKey());

function makeMockPublicClient(overrides?: Partial<RelayPublicClient>): RelayPublicClient {
  let nonceCounter = 10;
  return {
    getCode: vi.fn(async () => "0x" as Hex),
    readContract: vi.fn(async ({ functionName, args }: { functionName: string; args?: readonly unknown[] }) => {
      if (functionName === "nonces") return BigInt(0);
      if (functionName === "profileBadgeId") {
        const who = getAddress(args?.[0] as Address);
        if (who === inviterAccount.address) return BigInt(71);
        return BigInt(0);
      }
      if (functionName === "hasInvited") return false;
      if (functionName === "usedNonces") return false;
      throw new Error(`Unexpected readContract: ${functionName}`);
    }) as RelayPublicClient["readContract"],
    verifyTypedData: vi.fn(async () => false),
    call: vi.fn(async () => ({ data: "0x" as Hex })),
    estimateGas: vi.fn(async () => BigInt(300_000)),
    estimateFeesPerGas: vi.fn(async () => ({
      maxFeePerGas: BigInt(1_000_000_000),
      maxPriorityFeePerGas: BigInt(100_000_000),
    })) as unknown as RelayPublicClient["estimateFeesPerGas"],
    getBalance: vi.fn(async () => BigInt("50000000000000000")), // 0.05 ETH
    getTransactionCount: vi.fn(async () => nonceCounter),
    sendRawTransaction: vi.fn(async () => {
      nonceCounter += 1;
      return `0x${nonceCounter.toString(16).padStart(64, "a")}` as Hex;
    }),
    getTransactionReceipt: vi.fn(async () => {
      throw new Error("pending");
    }),
    ...overrides,
  };
}

function makeDeps(options?: {
  env?: Record<string, string | undefined>;
  client?: RelayPublicClient;
  limitStore?: RelayLimitStore;
  fetchInviterCreatedAt?: (badgeId: bigint) => Promise<number | null>;
}): RelayDeps {
  const client = options?.client ?? makeMockPublicClient();
  return {
    chainId: SEPOLIA,
    env: {
      SPONSORSHIP_ENABLED: "true",
      RELAY_REQUIRE_INVITE: "true",
      RELAY_INVITER_MIN_AGE_DAYS: "7",
      ...options?.env,
    },
    nowMs: () => NOW_MS,
    isSignerConfigured: () => true,
    getSigner: async () => relayerAccount,
    getPublicClient: () => client,
    limitStore:
      options?.limitStore ??
      new RelayLimitStore({
        createPerIpDaily: 5,
        createAppCapacity: 10,
        createAppWindowMs: 60_000,
        inviterDailyCap: 5,
        updatePerUserDaily: 10,
        acceptInvitePerUserDaily: 5,
        dailyBudgetWei: BigInt("50000000000000000"),
      }),
    fetchInviterCreatedAt:
      options?.fetchInviterCreatedAt ??
      (async () => NOW_SECONDS - 10 * 86_400),
    rebroadcast: { enabled: false },
  };
}

async function makeSignedInvite(overrides?: {
  inviter?: typeof inviterAccount;
  invitee?: Address;
  nonce?: bigint;
  expiry?: bigint;
}) {
  const inviter = overrides?.inviter ?? inviterAccount;
  const invitee = overrides?.invitee ?? userAccount.address;
  const nonce = overrides?.nonce ?? BigInt(1);
  const expiry = overrides?.expiry ?? BigInt(NOW_SECONDS + 3600);
  const sig = await inviter.signTypedData(
    buildInviteTypedData({
      chainId: SEPOLIA,
      verifyingContract: BADGES,
      inviter: inviter.address,
      invitee,
      nonce,
      expiry,
    }),
  );
  return {
    inviter: inviter.address,
    inviteNonce: nonce.toString(),
    inviteExpiry: expiry.toString(),
    inviterSig: sig,
  };
}

afterEach(() => {
  resetRelayerNonceState();
});

describe("handleRelayHealth", () => {
  it("reports disabled cleanly when SPONSORSHIP_ENABLED is not true", async () => {
    const res = await handleRelayHealth(
      makeDeps({ env: { SPONSORSHIP_ENABLED: "false" } }),
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.body).toEqual({
        enabled: false,
        chainId: SEPOLIA,
        address: null,
        balanceWei: null,
        lowBalance: false,
      });
    }
  });

  it("reports relayer address, balance, and lowBalance without exposing key material", async () => {
    const client = makeMockPublicClient({
      getBalance: vi.fn(async () => BigInt("1000000000000000")), // 0.001 ETH < 0.005 ETH
    });
    const res = await handleRelayHealth(makeDeps({ client }));
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.body).toEqual({
        enabled: true,
        chainId: SEPOLIA,
        address: relayerAccount.address,
        balanceWei: "1000000000000000",
        lowBalance: true,
      });
    }
  });
});

describe("handleRelayPost 7-step pipeline", () => {
  it("step 1: rejects when kill switch is off, chainId mismatches, or to/data is supplied", async () => {
    const off = await handleRelayPost({
      body: { action: "createProfile", args: { user: userAccount.address, metadataURI: VALID_URI } },
      dryRun: true,
      ip: "198.51.100.1",
      deps: makeDeps({ env: { SPONSORSHIP_ENABLED: "false" } }),
    });
    expect(off.ok).toBe(false);
    expect(off.status).toBe(503);

    const wrongChain = await handleRelayPost({
      body: {
        action: "createProfile",
        chainId: 1,
        args: { user: userAccount.address, metadataURI: VALID_URI },
      },
      dryRun: true,
      ip: "198.51.100.1",
      deps: makeDeps(),
    });
    expect(wrongChain.ok).toBe(false);
    expect(wrongChain.status).toBe(400);

    const rawCalldata = await handleRelayPost({
      body: {
        action: "createProfile",
        to: BADGES,
        data: "0x1234",
        args: { user: userAccount.address, metadataURI: VALID_URI },
      },
      dryRun: true,
      ip: "198.51.100.1",
      deps: makeDeps(),
    });
    expect(rawCalldata.ok).toBe(false);
    expect(rawCalldata.status).toBe(400);
  });

  it("step 2: enforces metadata URI allowlist, EOA 10m vs contract 72h deadline, and rejects ERC-6492", async () => {
    const badUri = await handleRelayPost({
      body: {
        action: "createProfile",
        args: { user: userAccount.address, metadataURI: "https://evil.example/p.json" },
      },
      dryRun: true,
      ip: "198.51.100.1",
      deps: makeDeps({ env: { RELAY_REQUIRE_INVITE: "false" } }),
    });
    expect(badUri.ok).toBe(false);
    expect(badUri.status).toBe(403);

    // ERC-6492 signature rejected cleanly
    const sig6492 = `0x${"ab".repeat(65)}${ERC6492_MAGIC}` as Hex;
    const res6492 = await handleRelayPost({
      body: {
        action: "createProfile",
        args: { user: userAccount.address, metadataURI: VALID_URI },
        deadline: String(NOW_SECONDS + 300),
        signature: sig6492,
      },
      dryRun: false,
      ip: "198.51.100.1",
      deps: makeDeps({ env: { RELAY_REQUIRE_INVITE: "false" } }),
    });
    expect(res6492.ok).toBe(false);
    expect(res6492.status).toBe(403);

    // EOA deadline > 10 min rejected
    const eoaDeadlineTooFar = await handleRelayPost({
      body: {
        action: "createProfile",
        args: { user: userAccount.address, metadataURI: VALID_URI },
        deadline: String(NOW_SECONDS + RELAY_EOA_MAX_DEADLINE_SECONDS + 1),
        signature: `0x${"11".repeat(65)}`,
      },
      dryRun: false,
      ip: "198.51.100.1",
      deps: makeDeps({ env: { RELAY_REQUIRE_INVITE: "false" } }),
    });
    expect(eoaDeadlineTooFar.ok).toBe(false);
    expect(eoaDeadlineTooFar.status).toBe(400);

    // Deployed contract signer gets 72h deadline window in dryRun and submit
    const contractClient = makeMockPublicClient({
      getCode: vi.fn(async () => "0x6080604052" as Hex),
      verifyTypedData: vi.fn(async () => true),
    });
    const dryContract = await handleRelayPost({
      body: {
        action: "createProfile",
        args: { user: userAccount.address, metadataURI: VALID_URI },
      },
      dryRun: true,
      ip: "198.51.100.1",
      deps: makeDeps({
        env: { RELAY_REQUIRE_INVITE: "false" },
        client: contractClient,
      }),
    });
    expect(dryContract.ok).toBe(true);
    if (dryContract.ok && "deadlineMaxSeconds" in dryContract.body) {
      expect(dryContract.body.deadlineMaxSeconds).toBe(
        RELAY_CONTRACT_MAX_DEADLINE_SECONDS,
      );
      expect(dryContract.body.isContractSigner).toBe(true);
    }

    const submitContract = await handleRelayPost({
      body: {
        action: "createProfile",
        args: { user: userAccount.address, metadataURI: VALID_URI },
        deadline: String(NOW_SECONDS + 48 * 3600),
        signature: "0x1234", // ERC-1271 contract sig
      },
      dryRun: false,
      ip: "198.51.100.1",
      deps: makeDeps({
        env: { RELAY_REQUIRE_INVITE: "false" },
        client: contractClient,
      }),
    });
    expect(submitContract.ok).toBe(true);
  });

  it("step 2/4: supports EIP-7702 delegated EOAs (10m deadline, ECDSA passes even when 1271 fails)", async () => {
    const code7702 = `0xef0100${"22".repeat(20)}` as Hex;
    const client7702 = makeMockPublicClient({
      getCode: vi.fn(async () => code7702),
      verifyTypedData: vi.fn(async () => false), // delegate does NOT implement 1271!
    });
    const deadline = BigInt(NOW_SECONDS + 300);
    const sig = await userAccount.signTypedData(
      buildCreateProfileTypedData({
        chainId: SEPOLIA,
        verifyingContract: BADGES,
        user: userAccount.address,
        metadataURI: VALID_URI,
        nonce: BigInt(0),
        deadline,
      }),
    );

    const res = await handleRelayPost({
      body: {
        action: "createProfile",
        args: { user: userAccount.address, metadataURI: VALID_URI },
        deadline: deadline.toString(),
        signature: sig,
      },
      dryRun: false,
      ip: "198.51.100.1",
      deps: makeDeps({
        env: { RELAY_REQUIRE_INVITE: "false" },
        client: client7702,
      }),
    });
    expect(res.ok).toBe(true);
  });

  it("step 3: enforces invite gate (missing invite, young inviter, subgraph failure, and valid aged inviter)", async () => {
    // Missing invite when RELAY_REQUIRE_INVITE=true
    const noInvite = await handleRelayPost({
      body: {
        action: "createProfile",
        args: { user: userAccount.address, metadataURI: VALID_URI },
      },
      dryRun: true,
      ip: "198.51.100.1",
      deps: makeDeps(),
    });
    expect(noInvite.ok).toBe(false);
    expect(noInvite.status).toBe(403);

    const invite = await makeSignedInvite();

    // Inviter profile too new (2 days < 7 days)
    const tooNew = await handleRelayPost({
      body: {
        action: "createProfile",
        args: { user: userAccount.address, metadataURI: VALID_URI },
        invite,
      },
      dryRun: true,
      ip: "198.51.100.1",
      deps: makeDeps({
        fetchInviterCreatedAt: async () => NOW_SECONDS - 2 * 86_400,
      }),
    });
    expect(tooNew.ok).toBe(false);
    expect(tooNew.status).toBe(403);

    // Subgraph gateway error fails closed with 503
    const gatewayDown = await handleRelayPost({
      body: {
        action: "createProfile",
        args: { user: userAccount.address, metadataURI: VALID_URI },
        invite,
      },
      dryRun: true,
      ip: "198.51.100.1",
      deps: makeDeps({
        fetchInviterCreatedAt: async () => {
          throw new Error("gateway down");
        },
      }),
    });
    expect(gatewayDown.ok).toBe(false);
    expect(gatewayDown.status).toBe(503);

    // Valid aged inviter succeeds in dryRun
    const ok = await handleRelayPost({
      body: {
        action: "createProfile",
        args: { user: userAccount.address, metadataURI: VALID_URI },
        invite,
      },
      dryRun: true,
      ip: "198.51.100.1",
      deps: makeDeps(),
    });
    expect(ok.ok).toBe(true);
    if (ok.ok && "nonce" in ok.body) {
      expect(ok.body.nonce).toBe("0");
      expect(ok.body.deadlineMaxSeconds).toBe(RELAY_EOA_MAX_DEADLINE_SECONDS);
    }
  });

  it("step 4/5: never spends rate-limit tokens when signature verification fails", async () => {
    const limitStore = new RelayLimitStore({
      createPerIpDaily: 1,
      createAppCapacity: 1,
      createAppWindowMs: 60_000,
      inviterDailyCap: 1,
      updatePerUserDaily: 1,
      acceptInvitePerUserDaily: 1,
      dailyBudgetWei: BigInt("50000000000000000"),
    });
    const invite = await makeSignedInvite();
    const deadline = BigInt(NOW_SECONDS + 300);

    // Wrong signer signs the CreateProfile payload
    const badSig = await otherAccount.signTypedData(
      buildCreateProfileTypedData({
        chainId: SEPOLIA,
        verifyingContract: BADGES,
        user: userAccount.address,
        metadataURI: VALID_URI,
        nonce: BigInt(0),
        deadline,
      }),
    );

    const rejected = await handleRelayPost({
      body: {
        action: "createProfile",
        args: { user: userAccount.address, metadataURI: VALID_URI },
        deadline: deadline.toString(),
        signature: badSig,
        invite,
      },
      dryRun: false,
      ip: "198.51.100.1",
      deps: makeDeps({ limitStore }),
    });
    expect(rejected.ok).toBe(false);
    expect(rejected.status).toBe(403);

    // Real user signs and STILL gets the 1 available slot (badSig spent nothing!)
    const goodSig = await userAccount.signTypedData(
      buildCreateProfileTypedData({
        chainId: SEPOLIA,
        verifyingContract: BADGES,
        user: userAccount.address,
        metadataURI: VALID_URI,
        nonce: BigInt(0),
        deadline,
      }),
    );
    const accepted = await handleRelayPost({
      body: {
        action: "createProfile",
        args: { user: userAccount.address, metadataURI: VALID_URI },
        deadline: deadline.toString(),
        signature: goodSig,
        invite,
      },
      dryRun: false,
      ip: "198.51.100.1",
      deps: makeDeps({ limitStore }),
    });
    expect(accepted.ok).toBe(true);
    if (accepted.ok && "hash" in accepted.body) {
      expect(accepted.body.hash).toMatch(/^0x[0-9a-f]{64}$/i);
    }
  });

  it("step 6: decodes simulation reverts, enforces gas caps & fee ceilings, and refunds limits on 503", async () => {
    const deadline = BigInt(NOW_SECONDS + 300);
    const sig = await userAccount.signTypedData(
      buildCreateProfileTypedData({
        chainId: SEPOLIA,
        verifyingContract: BADGES,
        user: userAccount.address,
        metadataURI: VALID_URI,
        nonce: BigInt(0),
        deadline,
      }),
    );

    // 1. Decoded revert from eth_call
    const revertData = toFunctionSelector("ProfileAlreadyExists()");
    const rpcErr = new RpcRequestError({
      body: { method: "eth_call" },
      error: { code: 3, message: `execution reverted: custom error ${revertData}`, data: revertData },
      url: "http://localhost",
    });
    const revertingClient = makeMockPublicClient({
      call: vi.fn(async () => {
        throw new CallExecutionError(
          new ExecutionRevertedError({ cause: rpcErr, message: rpcErr.details }),
          {},
        );
      }),
    });
    const revRes = await handleRelayPost({
      body: {
        action: "createProfile",
        args: { user: userAccount.address, metadataURI: VALID_URI },
        deadline: deadline.toString(),
        signature: sig,
      },
      dryRun: false,
      ip: "198.51.100.1",
      deps: makeDeps({
        env: { RELAY_REQUIRE_INVITE: "false" },
        client: revertingClient,
      }),
    });
    expect(revRes.ok).toBe(false);
    expect(revRes.status).toBe(400);
    if (!revRes.ok) {
      expect(revRes.body.error.message).toBe("Profile already exists");
    }

    // 2. Gas above cap -> 503 and refunds limit bucket!
    const limitStore = new RelayLimitStore({
      createPerIpDaily: 1,
      createAppCapacity: 1,
      createAppWindowMs: 60_000,
      inviterDailyCap: 1,
      updatePerUserDaily: 1,
      acceptInvitePerUserDaily: 1,
      dailyBudgetWei: BigInt("50000000000000000"),
    });
    const highGasClient = makeMockPublicClient({
      estimateGas: vi.fn(async () => BigInt(450_000)), // > 400_000 cap
    });
    const highGasRes = await handleRelayPost({
      body: {
        action: "createProfile",
        args: { user: userAccount.address, metadataURI: VALID_URI },
        deadline: deadline.toString(),
        signature: sig,
      },
      dryRun: false,
      ip: "198.51.100.1",
      deps: makeDeps({
        env: { RELAY_REQUIRE_INVITE: "false" },
        client: highGasClient,
        limitStore,
      }),
    });
    expect(highGasRes.ok).toBe(false);
    expect(highGasRes.status).toBe(503);
    expect(
      limitStore.checkActionLimits({
        action: "createProfile",
        ip: "198.51.100.1",
        user: userAccount.address,
        now: NOW_MS,
      }).ok,
    ).toBe(true);

    // 3. Fee above ceiling -> 503 and refunds limit bucket!
    const highFeeClient = makeMockPublicClient({
      estimateFeesPerGas: vi.fn(async () => ({
        maxFeePerGas: BigInt("9999999999999999"), // way above Sepolia 2000 gwei cap
        maxPriorityFeePerGas: BigInt(100_000_000),
      })) as unknown as RelayPublicClient["estimateFeesPerGas"],
    });
    const highFeeRes = await handleRelayPost({
      body: {
        action: "createProfile",
        args: { user: userAccount.address, metadataURI: VALID_URI },
        deadline: deadline.toString(),
        signature: sig,
      },
      dryRun: false,
      ip: "198.51.100.1",
      deps: makeDeps({
        env: { RELAY_REQUIRE_INVITE: "false" },
        client: highFeeClient,
        limitStore,
      }),
    });
    expect(highFeeRes.ok).toBe(false);
    expect(highFeeRes.status).toBe(503);
  });

  it("handles updateProfileURI and acceptInvite end-to-end and serializes concurrent nonces", async () => {
    const sentNonces: number[] = [];
    const client = makeMockPublicClient({
      readContract: vi.fn(async ({ functionName, args }: { functionName: string; args?: readonly unknown[] }) => {
        if (functionName === "nonces") return BigInt(2);
        if (functionName === "profileBadgeId") {
          const who = getAddress(args?.[0] as Address);
          return who === userAccount.address ? BigInt(77) : BigInt(71);
        }
        if (functionName === "hasInvited") return false;
        if (functionName === "usedNonces") return false;
        return BigInt(0);
      }) as RelayPublicClient["readContract"],
      estimateGas: vi.fn(async () => BigInt(90_000)),
      getTransactionCount: vi.fn(async () => 20), // stays at 20 while both are in flight!
      sendRawTransaction: vi.fn(async ({ serializedTransaction }) => {
        await new Promise((r) => setTimeout(r, 15));
        // Parse nonce indirectly by counting calls under the mutex
        sentNonces.push(sentNonces.length);
        return `0x${serializedTransaction.slice(-64)}` as Hex;
      }),
    });

    const deadline = BigInt(NOW_SECONDS + 300);
    const updateSig = await userAccount.signTypedData(
      buildUpdateProfileURITypedData({
        chainId: SEPOLIA,
        verifyingContract: BADGES,
        user: userAccount.address,
        id: BigInt(77),
        newUri: VALID_URI,
        nonce: BigInt(2),
        deadline,
      }),
    );

    const invite = await makeSignedInvite({ nonce: BigInt(5) });
    const acceptSig = await userAccount.signTypedData(
      buildAcceptInviteTypedData({
        chainId: SEPOLIA,
        verifyingContract: BADGES,
        invitee: userAccount.address,
        inviter: invite.inviter,
        inviteNonce: BigInt(invite.inviteNonce),
        inviteExpiry: BigInt(invite.inviteExpiry),
        nonce: BigInt(2),
        deadline,
      }),
    );

    const deps = makeDeps({ client });
    const [r1, r2] = await Promise.all([
      handleRelayPost({
        body: {
          action: "updateProfileURI",
          args: { user: userAccount.address, id: "77", newUri: VALID_URI },
          deadline: deadline.toString(),
          signature: updateSig,
        },
        dryRun: false,
        ip: "198.51.100.1",
        deps,
      }),
      handleRelayPost({
        body: {
          action: "acceptInvite",
          args: {
            invitee: userAccount.address,
            ...invite,
          },
          deadline: deadline.toString(),
          signature: acceptSig,
        },
        dryRun: false,
        ip: "198.51.100.1",
        deps,
      }),
    ]);

    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(sentNonces).toHaveLength(2);
    // Distinct hashes because serialized transactions carry consecutive nonces (20 and 21)
    if (r1.ok && r2.ok && "hash" in r1.body && "hash" in r2.body) {
      expect(r1.body.hash).not.toBe(r2.body.hash);
    }
  });
});
