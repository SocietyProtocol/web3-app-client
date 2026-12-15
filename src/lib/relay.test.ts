import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type Address,
  type Hex,
  CallExecutionError,
  ExecutionRevertedError,
  RpcRequestError,
  encodeAbiParameters,
  getAddress,
  toFunctionSelector,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

vi.mock("server-only", () => ({}));

import { EIP1271_MAGIC } from "@/lib/contract-signature";
import {
  ERC1271_VERIFY_GAS_CAP,
  RELAY_CONTRACT_MAX_DEADLINE_SECONDS,
  RELAY_EOA_MAX_DEADLINE_SECONDS,
  RELAY_MIN_DEADLINE_MARGIN_SECONDS,
  type RelayDeps,
  type RelayPublicClient,
  defaultFetchInviterCreatedAt,
  handleRelayHealth,
  handleRelayPost,
  resetInFlightUserNonces,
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
const ENCODED_EIP1271_MAGIC = encodeAbiParameters(
  [{ type: "bytes4" }],
  [EIP1271_MAGIC],
);

const relayerAccount = privateKeyToAccount(generatePrivateKey());
const userAccount = privateKeyToAccount(generatePrivateKey());
const inviterAccount = privateKeyToAccount(generatePrivateKey());
const otherAccount = privateKeyToAccount(generatePrivateKey());

function makeLimitStore(
  overrides?: Partial<ConstructorParameters<typeof RelayLimitStore>[0]>,
) {
  return new RelayLimitStore({
    requestsPerIpPerMinute: 60,
    createPerIpDaily: 5,
    createAppCapacity: 10,
    createAppWindowMs: 60_000,
    inviterDailyCap: 5,
    updatePerUserDaily: 10,
    acceptInvitePerUserDaily: 5,
    acceptInvitePerIpDaily: 5,
    acceptInviteAppCapacity: 10,
    acceptInviteAppWindowMs: 60_000,
    dailyBudgetWei: BigInt("50000000000000000"),
    ...overrides,
  });
}

function makeMockPublicClient(
  overrides?: Partial<RelayPublicClient>,
): RelayPublicClient {
  let nonceCounter = 10;
  return {
    getCode: vi.fn(async () => "0x" as Hex),
    readContract: vi.fn(
      async ({
        functionName,
        args,
      }: {
        functionName: string;
        args?: readonly unknown[];
      }) => {
        if (functionName === "nonces") return BigInt(0);
        if (functionName === "profileBadgeId") {
          const who = getAddress(args?.[0] as Address);
          if (who === inviterAccount.address) return BigInt(71);
          return BigInt(0);
        }
        if (functionName === "hasInvited") return false;
        if (functionName === "usedNonces") return false;
        throw new Error(`Unexpected readContract: ${functionName}`);
      },
    ) as RelayPublicClient["readContract"],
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
    limitStore: options?.limitStore ?? makeLimitStore(),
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
  resetInFlightUserNonces();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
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

describe("handleRelayPost 7-step pipeline & audit security invariants", () => {
  it("step 1: rejects when kill switch is off, chainId mismatches, or to/data is supplied", async () => {
    const off = await handleRelayPost({
      body: {
        action: "createProfile",
        args: { user: userAccount.address, metadataURI: VALID_URI },
      },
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

  it("step 2: enforces metadata URI allowlist, min deadline margin, EOA 10m vs gas-capped ERC-1271 72h, and rejects ERC-6492", async () => {
    const badUri = await handleRelayPost({
      body: {
        action: "createProfile",
        args: {
          user: userAccount.address,
          metadataURI: "https://evil.example/p.json",
        },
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

    // Deadline within minimum 15s margin is rejected with 400
    const tooClose = await handleRelayPost({
      body: {
        action: "createProfile",
        args: { user: userAccount.address, metadataURI: VALID_URI },
        deadline: String(NOW_SECONDS + RELAY_MIN_DEADLINE_MARGIN_SECONDS - 1),
        signature: `0x${"11".repeat(65)}`,
      },
      dryRun: false,
      ip: "198.51.100.1",
      deps: makeDeps({ env: { RELAY_REQUIRE_INVITE: "false" } }),
    });
    expect(tooClose.ok).toBe(false);
    expect(tooClose.status).toBe(400);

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

    // Deployed contract signer gets 72h deadline window and direct gas-capped ERC-1271 verification
    const callMock = vi.fn(
      async (args: { to?: Address; gas?: bigint; data?: Hex }) => {
        if (args.to && getAddress(args.to) === userAccount.address) {
          expect(args.gas).toBe(ERC1271_VERIFY_GAS_CAP);
          return { data: ENCODED_EIP1271_MAGIC };
        }
        return { data: "0x" as Hex };
      },
    );
    const contractClient = makeMockPublicClient({
      getCode: vi.fn(async () => "0x6080604052" as Hex),
      call: callMock as RelayPublicClient["call"],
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
    expect(callMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: userAccount.address,
        gas: ERC1271_VERIFY_GAS_CAP,
      }),
    );
  });

  it("step 2/4: supports EIP-7702 delegated EOAs (10m deadline, ECDSA passes even when delegate rejects 1271)", async () => {
    const code7702 = `0xef0100${"22".repeat(20)}` as Hex;
    const client7702 = makeMockPublicClient({
      getCode: vi.fn(async () => code7702),
      call: vi.fn(async (args: { to?: Address }) => {
        if (args.to && getAddress(args.to) === userAccount.address) {
          return { data: "0xffffffff00000000000000000000000000000000000000000000000000000000" as Hex };
        }
        return { data: "0x" as Hex };
      }) as RelayPublicClient["call"],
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

  it("step 3 (CRITICAL): rejects unauthenticated acceptInvite for fresh (inviter, invitee) pairs without profiles or aged inviter", async () => {
    const freshInviter = privateKeyToAccount(generatePrivateKey());
    const freshInvitee = privateKeyToAccount(generatePrivateKey());
    const deadline = BigInt(NOW_SECONDS + 300);

    // Case A: fresh random (inviter, invitee) neither holds a profile -> 403!
    const freshInvite = await makeSignedInvite({
      inviter: freshInviter,
      invitee: freshInvitee.address,
    });
    const freshAcceptSig = await freshInvitee.signTypedData(
      buildAcceptInviteTypedData({
        chainId: SEPOLIA,
        verifyingContract: BADGES,
        invitee: freshInvitee.address,
        inviter: freshInviter.address,
        inviteNonce: BigInt(freshInvite.inviteNonce),
        inviteExpiry: BigInt(freshInvite.inviteExpiry),
        nonce: BigInt(0),
        deadline,
      }),
    );
    const noProfilesRes = await handleRelayPost({
      body: {
        action: "acceptInvite",
        args: { invitee: freshInvitee.address, ...freshInvite },
        deadline: deadline.toString(),
        signature: freshAcceptSig,
      },
      dryRun: false,
      ip: "198.51.100.1",
      deps: makeDeps(),
    });
    expect(noProfilesRes.ok).toBe(false);
    expect(noProfilesRes.status).toBe(403);

    // Case B: invitee has profile, but inviter has NO profile -> 403!
    const inviteeHasProfileClient = makeMockPublicClient({
      readContract: vi.fn(
        async ({
          functionName,
          args,
        }: {
          functionName: string;
          args?: readonly unknown[];
        }) => {
          if (functionName === "nonces") return BigInt(0);
          if (functionName === "profileBadgeId") {
            const who = getAddress(args?.[0] as Address);
            return who === freshInvitee.address ? BigInt(90) : BigInt(0);
          }
          return false;
        },
      ) as RelayPublicClient["readContract"],
    });
    const noInviterProfileRes = await handleRelayPost({
      body: {
        action: "acceptInvite",
        args: { invitee: freshInvitee.address, ...freshInvite },
        deadline: deadline.toString(),
        signature: freshAcceptSig,
      },
      dryRun: false,
      ip: "198.51.100.1",
      deps: makeDeps({ client: inviteeHasProfileClient }),
    });
    expect(noInviterProfileRes.ok).toBe(false);
    expect(noInviterProfileRes.status).toBe(403);

    // Case C: both have profiles, but inviter's profile is too young (< 7 days) -> 403!
    const bothHaveProfileClient = makeMockPublicClient({
      readContract: vi.fn(
        async ({
          functionName,
          args,
        }: {
          functionName: string;
          args?: readonly unknown[];
        }) => {
          if (functionName === "nonces") return BigInt(0);
          if (functionName === "profileBadgeId") {
            const who = getAddress(args?.[0] as Address);
            if (who === freshInvitee.address) return BigInt(90);
            if (who === inviterAccount.address) return BigInt(71);
            return BigInt(0);
          }
          return false;
        },
      ) as RelayPublicClient["readContract"],
    });
    const agedInviterInvite = await makeSignedInvite({
      inviter: inviterAccount,
      invitee: freshInvitee.address,
    });
    const acceptAgedSig = await freshInvitee.signTypedData(
      buildAcceptInviteTypedData({
        chainId: SEPOLIA,
        verifyingContract: BADGES,
        invitee: freshInvitee.address,
        inviter: inviterAccount.address,
        inviteNonce: BigInt(agedInviterInvite.inviteNonce),
        inviteExpiry: BigInt(agedInviterInvite.inviteExpiry),
        nonce: BigInt(0),
        deadline,
      }),
    );
    const youngInviterRes = await handleRelayPost({
      body: {
        action: "acceptInvite",
        args: { invitee: freshInvitee.address, ...agedInviterInvite },
        deadline: deadline.toString(),
        signature: acceptAgedSig,
      },
      dryRun: false,
      ip: "198.51.100.1",
      deps: makeDeps({
        client: bothHaveProfileClient,
        fetchInviterCreatedAt: async () => NOW_SECONDS - 2 * 86_400,
      }),
    });
    expect(youngInviterRes.ok).toBe(false);
    expect(youngInviterRes.status).toBe(403);
  });

  it("step 3: enforces invite gate on createProfile (missing invite, young inviter, subgraph failure, and valid aged inviter)", async () => {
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

  it("step 4/5: rejects invalid signature BEFORE subgraph/invite RPC reads and spends ZERO rate-limit tokens", async () => {
    const fetchInviterCreatedAt = vi.fn(async () => NOW_SECONDS - 10 * 86_400);
    const limitStore = makeLimitStore({
      createPerIpDaily: 1,
      createAppCapacity: 1,
      inviterDailyCap: 1,
    });
    const invite = await makeSignedInvite();
    const deadline = BigInt(NOW_SECONDS + 300);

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
      deps: makeDeps({ limitStore, fetchInviterCreatedAt }),
    });
    expect(rejected.ok).toBe(false);
    expect(rejected.status).toBe(403);
    // Invalid user signature never triggered GraphQL inviter age check!
    expect(fetchInviterCreatedAt).not.toHaveBeenCalled();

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
      deps: makeDeps({ limitStore, fetchInviterCreatedAt }),
    });
    expect(accepted.ok).toBe(true);
    expect(fetchInviterCreatedAt).toHaveBeenCalledTimes(1);
  });

  it("step 6 (HIGH #2): simulation revert does NOT consume createAppWide or createByInviter buckets", async () => {
    const limitStore = makeLimitStore({
      createPerIpDaily: 1,
      createAppCapacity: 1,
      inviterDailyCap: 1,
    });
    const invite = await makeSignedInvite();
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

    const revertData = toFunctionSelector("ProfileAlreadyExists()");
    const rpcErr = new RpcRequestError({
      body: { method: "eth_call" },
      error: {
        code: 3,
        message: `execution reverted: custom error ${revertData}`,
        data: revertData,
      },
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
        invite,
      },
      dryRun: false,
      ip: "198.51.100.1",
      deps: makeDeps({ client: revertingClient, limitStore }),
    });
    expect(revRes.ok).toBe(false);
    expect(revRes.status).toBe(400);
    if (!revRes.ok) {
      expect(revRes.body.error.message).toBe("Profile already exists");
    }

    // All three create buckets (IP, inviter, app-wide) are STILL completely intact!
    expect(
      limitStore.checkActionLimits({
        action: "createProfile",
        ip: "198.51.100.1",
        user: userAccount.address,
        inviter: inviterAccount.address,
        now: NOW_MS,
      }).ok,
    ).toBe(true);

    // High gas and high fee also return 503 without consuming limits
    const highGasClient = makeMockPublicClient({
      estimateGas: vi.fn(async () => BigInt(450_000)),
    });
    const highGasRes = await handleRelayPost({
      body: {
        action: "createProfile",
        args: { user: userAccount.address, metadataURI: VALID_URI },
        deadline: deadline.toString(),
        signature: sig,
        invite,
      },
      dryRun: false,
      ip: "198.51.100.1",
      deps: makeDeps({ client: highGasClient, limitStore }),
    });
    expect(highGasRes.ok).toBe(false);
    expect(highGasRes.status).toBe(503);

    const highFeeClient = makeMockPublicClient({
      estimateFeesPerGas: vi.fn(async () => ({
        maxFeePerGas: BigInt("9999999999999999"),
        maxPriorityFeePerGas: BigInt(100_000_000),
      })) as unknown as RelayPublicClient["estimateFeesPerGas"],
    });
    const highFeeRes = await handleRelayPost({
      body: {
        action: "createProfile",
        args: { user: userAccount.address, metadataURI: VALID_URI },
        deadline: deadline.toString(),
        signature: sig,
        invite,
      },
      dryRun: false,
      ip: "198.51.100.1",
      deps: makeDeps({ client: highFeeClient, limitStore }),
    });
    expect(highFeeRes.ok).toBe(false);
    expect(highFeeRes.status).toBe(503);

    // Still intact!
    expect(
      limitStore.checkActionLimits({
        action: "createProfile",
        ip: "198.51.100.1",
        user: userAccount.address,
        inviter: inviterAccount.address,
        now: NOW_MS,
      }).ok,
    ).toBe(true);
  });

  it("step 5/7 (HIGH #3): rejects concurrent identical same-nonce requests with 409 so only one broadcasts", async () => {
    const sendRawTransaction = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 25));
      return `0x${"bb".repeat(32)}` as Hex;
    });
    const client = makeMockPublicClient({ sendRawTransaction });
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

    const body = {
      action: "createProfile" as const,
      args: { user: userAccount.address, metadataURI: VALID_URI },
      deadline: deadline.toString(),
      signature: sig,
    };
    const deps = makeDeps({
      env: { RELAY_REQUIRE_INVITE: "false" },
      client,
    });

    const [a, b] = await Promise.all([
      handleRelayPost({ body, dryRun: false, ip: "198.51.100.1", deps }),
      handleRelayPost({ body, dryRun: false, ip: "198.51.100.1", deps }),
    ]);

    const statuses = [a.status, b.status].sort((x, y) => x - y);
    expect(statuses).toEqual([200, 409]);
    expect(sendRawTransaction).toHaveBeenCalledTimes(1);
  });

  it("handles updateProfileURI and acceptInvite end-to-end across distinct signers and serializes concurrent relayer nonces", async () => {
    const secondUser = privateKeyToAccount(generatePrivateKey());
    const sentHashes: Hex[] = [];
    const client = makeMockPublicClient({
      readContract: vi.fn(
        async ({
          functionName,
          args,
        }: {
          functionName: string;
          args?: readonly unknown[];
        }) => {
          if (functionName === "nonces") return BigInt(2);
          if (functionName === "profileBadgeId") {
            const who = getAddress(args?.[0] as Address);
            if (who === userAccount.address) return BigInt(77);
            if (who === secondUser.address) return BigInt(78);
            if (who === inviterAccount.address) return BigInt(71);
            return BigInt(0);
          }
          if (functionName === "hasInvited") return false;
          if (functionName === "usedNonces") return false;
          return BigInt(0);
        },
      ) as RelayPublicClient["readContract"],
      estimateGas: vi.fn(async () => BigInt(90_000)),
      getTransactionCount: vi.fn(async () => 20),
      sendRawTransaction: vi.fn(async ({ serializedTransaction }) => {
        await new Promise((r) => setTimeout(r, 15));
        const hash = `0x${serializedTransaction.slice(-64)}` as Hex;
        sentHashes.push(hash);
        return hash;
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

    const invite = await makeSignedInvite({
      invitee: secondUser.address,
      nonce: BigInt(5),
    });
    const acceptSig = await secondUser.signTypedData(
      buildAcceptInviteTypedData({
        chainId: SEPOLIA,
        verifyingContract: BADGES,
        invitee: secondUser.address,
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
            invitee: secondUser.address,
            ...invite,
          },
          deadline: deadline.toString(),
          signature: acceptSig,
        },
        dryRun: false,
        ip: "198.51.100.2",
        deps,
      }),
    ]);

    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(sentHashes).toHaveLength(2);
    if (r1.ok && r2.ok && "hash" in r1.body && "hash" in r2.body) {
      expect(r1.body.hash).not.toBe(r2.body.hash);
    }
  });

  it("defaultFetchInviterCreatedAt throws when GraphQL response contains errors (LOW #7)", async () => {
    vi.stubEnv("GRAPH_QUERY_GATEWAY_URL", "https://gateway.example/graphql");
    vi.stubEnv("GRAPH_QUERY_GATEWAY_TOKEN", "test-token");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          data: { badge: null },
          errors: [{ message: "subgraph indexing error" }],
        }),
      ),
    );

    await expect(defaultFetchInviterCreatedAt(BigInt(71))).rejects.toThrow(
      /GraphQL errors/i,
    );
  });
});
