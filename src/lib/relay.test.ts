import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type Address,
  type Hex,
  encodeErrorResult,
  getAddress,
  parseTransaction,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

vi.mock("server-only", () => ({}));

import { SocietyProtocolBadgesABI } from "@/abis/SocietyProtocolBadges";
import { PREVIEW_METADATA_URI } from "@/lib/payment-label";
import {
  DEFAULT_ACTION_GAS,
  EOA_ETH_TRANSFER_GAS,
  type RelayPublicClient,
  handleRelayHealth,
  handleRelayPost,
  resetInFlightDrips,
} from "@/lib/relay";
import { RelayLimitStore, readRelayLimitConfig } from "@/lib/relay-limits";
import { resetRelayerNonceState } from "@/lib/relay-sender";
import {
  buildGasDripTypedData,
  buildInviteTypedData,
} from "@/lib/relay-typed-data";
import { badgesAddress } from "@/lib/sponsorship-policy";

const SEPOLIA = 11155111;
const BADGES = badgesAddress(SEPOLIA)!;
const T0_MS = 1_800_000_000_000;
const T0_SEC = BigInt(Math.floor(T0_MS / 1000));
const TEN_DAYS_AGO = Number(T0_SEC) - 10 * 86_400;
const ONE_DAY_AGO = Number(T0_SEC) - 1 * 86_400;

const RELAYER = privateKeyToAccount(generatePrivateKey());
const USER = privateKeyToAccount(generatePrivateKey());
const INVITER = privateKeyToAccount(generatePrivateKey());
const OTHER = privateKeyToAccount(generatePrivateKey());

const DEFAULT_MAX_FEE = BigInt(1_000_000_000); // 1 gwei
const DEFAULT_PRIORITY_FEE = BigInt(100_000_000); // 0.1 gwei

const ERC6492_MAGIC =
  "6492649264926492649264926492649264926492649264926492649264926492";

function enabledEnv(extra: Record<string, string> = {}) {
  return {
    SPONSORSHIP_ENABLED: "true",
    RELAY_REQUIRE_INVITE: "true",
    RELAY_INVITER_MIN_AGE_DAYS: "7",
    RELAY_DAILY_BUDGET_WEI: "50000000000000000", // 0.05 ETH
    ...extra,
  };
}

function createMockPublicClient(overrides?: {
  profileIds?: Record<string, bigint>;
  hasInvited?: Record<string, boolean>;
  usedNonces?: Record<string, boolean>;
  codes?: Record<string, Hex>;
  balances?: Record<string, bigint>;
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
  estimateGas?: (args: {
    account?: Address;
    to?: Address;
    data?: Hex;
    value?: bigint;
  }) => Promise<bigint>;
  call?: (args: {
    account?: Address;
    to?: Address;
    data?: Hex;
    gas?: bigint;
  }) => Promise<{ data?: Hex }>;
  sendRawTransaction?: (args: { serializedTransaction: Hex }) => Promise<Hex>;
}): RelayPublicClient & {
  sentRawTxs: Hex[];
} {
  const sentRawTxs: Hex[] = [];
  const profileIds = overrides?.profileIds ?? {
    [INVITER.address.toLowerCase()]: BigInt(1),
  };
  const hasInvited = overrides?.hasInvited ?? {};
  const usedNonces = overrides?.usedNonces ?? {};
  const codes = overrides?.codes ?? {};
  const balances = overrides?.balances ?? {
    [RELAYER.address.toLowerCase()]: BigInt("1000000000000000000"), // 1 ETH
    [USER.address.toLowerCase()]: BigInt(0),
  };

  return {
    sentRawTxs,
    getCode: vi.fn(async ({ address }: { address: Address }) => {
      return codes[address.toLowerCase()] ?? "0x";
    }) as RelayPublicClient["getCode"],
    readContract: vi.fn(
      async ({
        functionName,
        args,
      }: {
        functionName: string;
        args?: readonly unknown[];
      }) => {
        if (functionName === "profileBadgeId") {
          const addr = String(args?.[0] ?? "").toLowerCase();
          return profileIds[addr] ?? BigInt(0);
        }
        if (functionName === "hasInvited") {
          const key = `${String(args?.[0] ?? "").toLowerCase()}:${String(args?.[1] ?? "").toLowerCase()}`;
          return hasInvited[key] ?? false;
        }
        if (functionName === "usedNonces") {
          const key = `${String(args?.[0] ?? "").toLowerCase()}:${String(args?.[1] ?? "")}`;
          return usedNonces[key] ?? false;
        }
        throw new Error(`Unexpected readContract: ${functionName}`);
      },
    ) as RelayPublicClient["readContract"],
    call: vi.fn(
      overrides?.call ?? (async () => ({ data: "0x" as Hex })),
    ) as RelayPublicClient["call"],
    estimateGas: vi.fn(
      overrides?.estimateGas ??
        (async (args) => {
          if (args.value && args.value > BigInt(0)) return BigInt(28_000);
          return BigInt(220_000);
        }),
    ) as RelayPublicClient["estimateGas"],
    estimateFeesPerGas: vi.fn(async () => ({
      maxFeePerGas: overrides?.maxFeePerGas ?? DEFAULT_MAX_FEE,
      maxPriorityFeePerGas:
        overrides?.maxPriorityFeePerGas ?? DEFAULT_PRIORITY_FEE,
    })) as RelayPublicClient["estimateFeesPerGas"],
    getBalance: vi.fn(async ({ address }: { address: Address }) => {
      return balances[address.toLowerCase()] ?? BigInt(0);
    }) as RelayPublicClient["getBalance"],
    getTransactionCount: vi.fn(
      async () => 0,
    ) as RelayPublicClient["getTransactionCount"],
    sendRawTransaction: vi.fn(
      overrides?.sendRawTransaction ??
        (async ({ serializedTransaction }: { serializedTransaction: Hex }) => {
          sentRawTxs.push(serializedTransaction);
          return `0x${String(sentRawTxs.length).padStart(64, "a")}` as Hex;
        }),
    ) as RelayPublicClient["sendRawTransaction"],
    getTransactionReceipt: vi.fn(async () => {
      throw new Error("pending");
    }) as RelayPublicClient["getTransactionReceipt"],
  };
}

async function makeValidInvite(params?: {
  inviter?: typeof INVITER;
  invitee?: Address;
  nonce?: bigint;
  expiry?: bigint;
}) {
  const inviter = params?.inviter ?? INVITER;
  const invitee = params?.invitee ?? USER.address;
  const nonce = params?.nonce ?? BigInt(1);
  const expiry = params?.expiry ?? T0_SEC + BigInt(3600);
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

async function signGasDrip(params: {
  signer?: typeof USER;
  action: "createProfile" | "acceptInvite";
  maxDripWei: bigint;
  nonce: bigint;
  deadline?: bigint;
}) {
  const signer = params.signer ?? USER;
  const deadline = params.deadline ?? T0_SEC + BigInt(300);
  const signature = await signer.signTypedData(
    buildGasDripTypedData({
      chainId: SEPOLIA,
      verifyingContract: BADGES,
      recipient: signer.address,
      action: params.action,
      maxDripWei: params.maxDripWei,
      nonce: params.nonce,
      deadline,
    }),
  );
  return { deadline: deadline.toString(), signature };
}

afterEach(() => {
  resetRelayerNonceState();
  resetInFlightDrips();
});

describe("handleRelayHealth", () => {
  it("returns enabled:false cleanly when SPONSORSHIP_ENABLED is not true", async () => {
    const res = await handleRelayHealth({
      chainId: SEPOLIA,
      env: { SPONSORSHIP_ENABLED: "false" },
    });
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

  it("reports relayer address, balance, and lowBalance flag when enabled", async () => {
    const client = createMockPublicClient({
      balances: { [RELAYER.address.toLowerCase()]: BigInt("1000") },
    });
    const res = await handleRelayHealth({
      chainId: SEPOLIA,
      env: enabledEnv({ RELAY_LOW_BALANCE_WEI: "5000" }),
      isSignerConfigured: () => true,
      getSigner: async () => RELAYER,
      getPublicClient: () => client,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.body).toEqual({
        enabled: true,
        chainId: SEPOLIA,
        address: RELAYER.address,
        balanceWei: "1000",
        lowBalance: true,
      });
    }
  });
});

describe("handleRelayPost (Invite-Gated Dynamic ETH Gas Drip)", () => {
  it("dryRun quotes combined createProfile + acceptInvite drip for 0-ETH invited user and submit drips exact ETH", async () => {
    const client = createMockPublicClient();
    const limitStore = new RelayLimitStore(
      readRelayLimitConfig(enabledEnv()),
    );
    const invite = await makeValidInvite();
    const deps = {
      chainId: SEPOLIA,
      env: enabledEnv(),
      nowMs: () => T0_MS,
      generateNonce: () => BigInt(777),
      isSignerConfigured: () => true,
      getSigner: async () => RELAYER,
      getPublicClient: () => client,
      limitStore,
      fetchInviterCreatedAt: async () => TEN_DAYS_AGO,
      rebroadcast: { enabled: false },
    };

    const dry = await handleRelayPost({
      dryRun: true,
      ip: "203.0.113.10",
      body: {
        action: "createProfile",
        chainId: SEPOLIA,
        args: { user: USER.address, metadataURI: PREVIEW_METADATA_URI },
        invite,
      },
      deps,
    });

    expect(dry.ok).toBe(true);
    if (!dry.ok || !("dripWei" in dry.body) || !("maxDripWei" in dry.body)) {
      throw new Error("Expected dryRun response");
    }

    // createProfile (220k * 1.25 = 275k) + acceptInvite (180k * 1.25 = 225k) = 500k gas
    // bufferedMaxFeePerGas = 1 gwei * 1.35 = 1.35 gwei -> 500k * 1.35 gwei = 675,000 gwei
    const expectedRequired = BigInt(500_000) * BigInt(1_350_000_000);
    expect(dry.body.includesAcceptInvite).toBe(true);
    expect(dry.body.requiredWei).toBe(expectedRequired.toString());
    expect(dry.body.dripWei).toBe(expectedRequired.toString());
    expect(dry.body.nonce).toBe("777");
    expect(dry.body.isContractSigner).toBe(false);

    const { deadline, signature } = await signGasDrip({
      action: "createProfile",
      maxDripWei: BigInt(dry.body.maxDripWei),
      nonce: BigInt(dry.body.nonce),
    });

    const submit = await handleRelayPost({
      dryRun: false,
      ip: "203.0.113.10",
      body: {
        action: "createProfile",
        chainId: SEPOLIA,
        args: { user: USER.address, metadataURI: PREVIEW_METADATA_URI },
        invite,
        maxDripWei: dry.body.maxDripWei,
        nonce: dry.body.nonce,
        deadline,
        signature,
      },
      deps,
    });

    expect(submit.ok).toBe(true);
    if (!submit.ok || !("hash" in submit.body)) {
      throw new Error("Expected submit response");
    }
    expect(submit.body.dripWei).toBe(expectedRequired.toString());
    expect(client.sentRawTxs).toHaveLength(1);

    const parsedTx = parseTransaction(client.sentRawTxs[0]);
    expect(getAddress(parsedTx.to!)).toBe(USER.address);
    expect(parsedTx.value).toBe(expectedRequired);
    expect(parsedTx.gas).toBe(EOA_ETH_TRANSFER_GAS);
    expect(parsedTx.data ?? "0x").toBe("0x");
  });

  it("refuses with 403 when user wallet already holds enough ETH for gas", async () => {
    const client = createMockPublicClient({
      balances: {
        [RELAYER.address.toLowerCase()]: BigInt("1000000000000000000"),
        [USER.address.toLowerCase()]: BigInt("10000000000000000"), // 0.01 ETH >> 0.000675 ETH
      },
    });
    const invite = await makeValidInvite();

    const res = await handleRelayPost({
      dryRun: true,
      ip: "203.0.113.10",
      body: {
        action: "createProfile",
        args: { user: USER.address, metadataURI: PREVIEW_METADATA_URI },
        invite,
      },
      deps: {
        chainId: SEPOLIA,
        env: enabledEnv(),
        nowMs: () => T0_MS,
        isSignerConfigured: () => true,
        getSigner: async () => RELAYER,
        getPublicClient: () => client,
        limitStore: new RelayLimitStore(readRelayLimitConfig(enabledEnv())),
        fetchInviterCreatedAt: async () => TEN_DAYS_AGO,
      },
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(403);
      expect(res.body.error.message).toMatch(/already has enough ETH/i);
    }
  });

  it("drips only the exact shortfall when user has partial ETH", async () => {
    const partialBalance = BigInt(200_000) * BigInt(1_350_000_000);
    const client = createMockPublicClient({
      balances: {
        [RELAYER.address.toLowerCase()]: BigInt("1000000000000000000"),
        [USER.address.toLowerCase()]: partialBalance,
      },
    });
    const invite = await makeValidInvite();

    const res = await handleRelayPost({
      dryRun: true,
      ip: "203.0.113.10",
      body: {
        action: "createProfile",
        args: { user: USER.address, metadataURI: PREVIEW_METADATA_URI },
        invite,
      },
      deps: {
        chainId: SEPOLIA,
        env: enabledEnv(),
        nowMs: () => T0_MS,
        isSignerConfigured: () => true,
        getSigner: async () => RELAYER,
        getPublicClient: () => client,
        limitStore: new RelayLimitStore(readRelayLimitConfig(enabledEnv())),
        fetchInviterCreatedAt: async () => TEN_DAYS_AGO,
      },
    });

    expect(res.ok).toBe(true);
    if (res.ok && "dripWei" in res.body && "requiredWei" in res.body) {
      const expectedShortfall =
        BigInt(500_000) * BigInt(1_350_000_000) - partialBalance;
      expect(res.body.dripWei).toBe(expectedShortfall.toString());
    }
  });

  it("rejects repeatable updateProfileURI action so profile edits cannot be abused as an ETH faucet", async () => {
    const client = createMockPublicClient();
    const res = await handleRelayPost({
      dryRun: true,
      ip: "203.0.113.10",
      body: {
        action: "updateProfileURI",
        args: { user: USER.address, id: "1", newUri: PREVIEW_METADATA_URI },
      },
      deps: {
        chainId: SEPOLIA,
        env: enabledEnv(),
        isSignerConfigured: () => true,
        getSigner: async () => RELAYER,
        getPublicClient: () => client,
        limitStore: new RelayLimitStore(readRelayLimitConfig(enabledEnv())),
      },
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(400);
      expect(res.body.error.message).toMatch(/Unsupported relay action/i);
    }
  });

  it("rejects raw to/data/value fields, ERC-6492 signatures, missing invite, and young inviter", async () => {
    const client = createMockPublicClient();
    const baseDeps = {
      chainId: SEPOLIA,
      env: enabledEnv(),
      nowMs: () => T0_MS,
      isSignerConfigured: () => true,
      getSigner: async () => RELAYER,
      getPublicClient: () => client,
      limitStore: new RelayLimitStore(readRelayLimitConfig(enabledEnv())),
    };

    const withValue = await handleRelayPost({
      dryRun: true,
      ip: "203.0.113.10",
      body: {
        action: "createProfile",
        value: "1000",
        args: { user: USER.address, metadataURI: PREVIEW_METADATA_URI },
      },
      deps: baseDeps,
    });
    expect(withValue.ok).toBe(false);
    if (!withValue.ok) expect(withValue.status).toBe(400);

    const noInvite = await handleRelayPost({
      dryRun: true,
      ip: "203.0.113.10",
      body: {
        action: "createProfile",
        args: { user: USER.address, metadataURI: PREVIEW_METADATA_URI },
      },
      deps: baseDeps,
    });
    expect(noInvite.ok).toBe(false);
    if (!noInvite.ok) expect(noInvite.status).toBe(403);

    const youngInvite = await makeValidInvite();
    const tooYoung = await handleRelayPost({
      dryRun: true,
      ip: "203.0.113.10",
      body: {
        action: "createProfile",
        args: { user: USER.address, metadataURI: PREVIEW_METADATA_URI },
        invite: youngInvite,
      },
      deps: { ...baseDeps, fetchInviterCreatedAt: async () => ONE_DAY_AGO },
    });
    expect(tooYoung.ok).toBe(false);
    if (!tooYoung.ok) {
      expect(tooYoung.status).toBe(403);
      expect(tooYoung.body.error.message).toMatch(/at least 7 days old/i);
    }

    const erc6492 = await handleRelayPost({
      dryRun: false,
      ip: "203.0.113.10",
      body: {
        action: "createProfile",
        args: { user: USER.address, metadataURI: PREVIEW_METADATA_URI },
        invite: youngInvite,
        maxDripWei: "1000000000000000",
        nonce: "1",
        deadline: (T0_SEC + BigInt(300)).toString(),
        signature: `0x${"ab".repeat(65)}${ERC6492_MAGIC}`,
      },
      deps: { ...baseDeps, fetchInviterCreatedAt: async () => TEN_DAYS_AGO },
    });
    expect(erc6492.ok).toBe(false);
    if (!erc6492.ok) expect(erc6492.status).toBe(403);
  });

  it("blocks replay of the same signed claim nonce, same user, or same invite nonce even if attacker sweeps ETH back to 0", async () => {
    const client = createMockPublicClient();
    const limitStore = new RelayLimitStore(
      readRelayLimitConfig(
        enabledEnv({
          RELAY_CREATE_PER_USER_DAILY: "5", // isolate dedup & in-flight checks
          RELAY_CREATE_PER_IP_DAILY: "5",
          RELAY_CREATE_APP_CAPACITY: "5",
        }),
      ),
    );
    const invite = await makeValidInvite({ nonce: BigInt(99) });
    const deps = {
      chainId: SEPOLIA,
      env: enabledEnv(),
      nowMs: () => T0_MS,
      isSignerConfigured: () => true,
      getSigner: async () => RELAYER,
      getPublicClient: () => client,
      limitStore,
      fetchInviterCreatedAt: async () => TEN_DAYS_AGO,
      rebroadcast: { enabled: false },
    };

    const sig1 = await signGasDrip({
      action: "createProfile",
      maxDripWei: BigInt("1000000000000000"),
      nonce: BigInt(1001),
    });

    const first = await handleRelayPost({
      dryRun: false,
      ip: "203.0.113.10",
      body: {
        action: "createProfile",
        args: { user: USER.address, metadataURI: PREVIEW_METADATA_URI },
        invite,
        maxDripWei: "1000000000000000",
        nonce: "1001",
        ...sig1,
      },
      deps,
    });
    expect(first.ok).toBe(true);

    // Immediate replay of exact same signature -> 403 (consumed claim nonce)
    const replay = await handleRelayPost({
      dryRun: false,
      ip: "203.0.113.10",
      body: {
        action: "createProfile",
        args: { user: USER.address, metadataURI: PREVIEW_METADATA_URI },
        invite,
        maxDripWei: "1000000000000000",
        nonce: "1001",
        ...sig1,
      },
      deps,
    });
    expect(replay.ok).toBe(false);
    if (!replay.ok) expect(replay.status).toBe(403);

    // Fresh claim nonce with the SAME invite nonce (after attacker sweeps ETH back to 0) -> 403 (invite already dripped)
    const sig2 = await signGasDrip({
      action: "createProfile",
      maxDripWei: BigInt("1000000000000000"),
      nonce: BigInt(1002),
    });
    const sameInvite = await handleRelayPost({
      dryRun: false,
      ip: "198.51.100.22",
      body: {
        action: "createProfile",
        args: { user: USER.address, metadataURI: PREVIEW_METADATA_URI },
        invite,
        maxDripWei: "1000000000000000",
        nonce: "1002",
        ...sig2,
      },
      deps,
    });
    expect(sameInvite.ok).toBe(false);
    if (!sameInvite.ok) {
      expect(sameInvite.status).toBe(403);
      expect(sameInvite.body.error.message).toMatch(/already been claimed/i);
    }

    // Fresh invite nonce for the SAME user within 60s in-flight lock -> 409 Conflict
    const invite2 = await makeValidInvite({ nonce: BigInt(100) });
    const sig3 = await signGasDrip({
      action: "createProfile",
      maxDripWei: BigInt("1000000000000000"),
      nonce: BigInt(1003),
    });
    const inFlight = await handleRelayPost({
      dryRun: false,
      ip: "198.51.100.22",
      body: {
        action: "createProfile",
        args: { user: USER.address, metadataURI: PREVIEW_METADATA_URI },
        invite: invite2,
        maxDripWei: "1000000000000000",
        nonce: "1003",
        ...sig3,
      },
      deps,
    });
    expect(inFlight.ok).toBe(false);
    if (!inFlight.ok) expect(inFlight.status).toBe(409);
  });

  it("falls back to DEFAULT_ACTION_GAS when estimateGas rejects 0-ETH from address while eth_call succeeded", async () => {
    const client = createMockPublicClient({
      estimateGas: async () => {
        throw new Error("insufficient funds for gas * price + value");
      },
    });
    const invite = await makeValidInvite();

    const dry = await handleRelayPost({
      dryRun: true,
      ip: "203.0.113.10",
      body: {
        action: "createProfile",
        args: { user: USER.address, metadataURI: PREVIEW_METADATA_URI },
        invite,
      },
      deps: {
        chainId: SEPOLIA,
        env: enabledEnv(),
        nowMs: () => T0_MS,
        isSignerConfigured: () => true,
        getSigner: async () => RELAYER,
        getPublicClient: () => client,
        limitStore: new RelayLimitStore(readRelayLimitConfig(enabledEnv())),
        fetchInviterCreatedAt: async () => TEN_DAYS_AGO,
      },
    });

    expect(dry.ok).toBe(true);
    if (dry.ok && "requiredWei" in dry.body) {
      const expectedGas =
        BigInt(450_000) + // DEFAULT_ACTION_GAS.createProfile (360k) * 1.25 = 450k (at cap)
        (DEFAULT_ACTION_GAS.acceptInvite * BigInt(125)) / BigInt(100);
      expect(dry.body.requiredWei).toBe(
        (expectedGas * BigInt(1_350_000_000)).toString(),
      );
    }
  });

  it("refuses with decoded 400 revert if V1 eth_call simulation fails and does not spend rate limits", async () => {
    const revertData = encodeErrorResult({
      abi: SocietyProtocolBadgesABI,
      errorName: "AlreadyInvited",
    });
    const client = createMockPublicClient({
      call: async () => {
        throw Object.assign(new Error("execution reverted"), {
          data: revertData,
        });
      },
    });
    const limitStore = new RelayLimitStore(
      readRelayLimitConfig(enabledEnv({ RELAY_CREATE_PER_USER_DAILY: "1" })),
    );
    const invite = await makeValidInvite();
    const sig = await signGasDrip({
      action: "createProfile",
      maxDripWei: BigInt("1000000000000000"),
      nonce: BigInt(55),
    });

    const res = await handleRelayPost({
      dryRun: false,
      ip: "203.0.113.10",
      body: {
        action: "createProfile",
        args: { user: USER.address, metadataURI: PREVIEW_METADATA_URI },
        invite,
        maxDripWei: "1000000000000000",
        nonce: "55",
        ...sig,
      },
      deps: {
        chainId: SEPOLIA,
        env: enabledEnv(),
        nowMs: () => T0_MS,
        isSignerConfigured: () => true,
        getSigner: async () => RELAYER,
        getPublicClient: () => client,
        limitStore,
        fetchInviterCreatedAt: async () => TEN_DAYS_AGO,
      },
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(400);
    // Bucket was NOT burned by a reverting simulation
    expect(
      limitStore.checkActionLimits({
        action: "createProfile",
        ip: "203.0.113.10",
        user: USER.address,
        inviter: INVITER.address,
        now: T0_MS,
      }).ok,
    ).toBe(true);
  });

  it("rejects deployed smart contract recipients with 403 and rejects EIP-7702 EOAs whose receive() exceeds 60,000 gas", async () => {
    const invite = await makeValidInvite();
    const contractClient = createMockPublicClient({
      codes: { [USER.address.toLowerCase()]: "0x60806040" },
    });

    const contractRes = await handleRelayPost({
      dryRun: true,
      ip: "203.0.113.10",
      body: {
        action: "createProfile",
        args: { user: USER.address, metadataURI: PREVIEW_METADATA_URI },
        invite,
      },
      deps: {
        chainId: SEPOLIA,
        env: enabledEnv(),
        nowMs: () => T0_MS,
        isSignerConfigured: () => true,
        getSigner: async () => RELAYER,
        getPublicClient: () => contractClient,
        limitStore: new RelayLimitStore(readRelayLimitConfig(enabledEnv())),
        fetchInviterCreatedAt: async () => TEN_DAYS_AGO,
      },
    });
    expect(contractRes.ok).toBe(false);
    if (!contractRes.ok) {
      expect(contractRes.status).toBe(403);
      expect(contractRes.body.error.message).toMatch(/Smart contract wallets/i);
    }

    // EIP-7702 delegated EOA (0xef0100 + 20 bytes) with gas-griefing receive() > 60k
    const eip7702Client = createMockPublicClient({
      codes: {
        [USER.address.toLowerCase()]:
          `0xef0100${"11".repeat(20)}` as Hex,
      },
      estimateGas: async (args) => {
        if (args.value && args.value > BigInt(0)) return BigInt(90_000);
        return BigInt(220_000);
      },
    });

    const res = await handleRelayPost({
      dryRun: true,
      ip: "203.0.113.10",
      body: {
        action: "createProfile",
        args: { user: USER.address, metadataURI: PREVIEW_METADATA_URI },
        invite,
      },
      deps: {
        chainId: SEPOLIA,
        env: enabledEnv(),
        nowMs: () => T0_MS,
        isSignerConfigured: () => true,
        getSigner: async () => RELAYER,
        getPublicClient: () => eip7702Client,
        limitStore: new RelayLimitStore(readRelayLimitConfig(enabledEnv())),
        fetchInviterCreatedAt: async () => TEN_DAYS_AGO,
      },
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(403);
      expect(res.body.error.message).toMatch(/cannot receive sponsored gas safely/i);
    }
  });

  it("rejects inviteExpiry > 7 days and blocks double-drip across createProfile -> acceptInvite on the same invite", async () => {
    const client = createMockPublicClient({
      profileIds: {
        [INVITER.address.toLowerCase()]: BigInt(1),
      },
    });
    const limitStore = new RelayLimitStore(
      readRelayLimitConfig(enabledEnv({ RELAY_DRIP_PER_USER_DAILY: "5" })),
    );

    const longExpiryInvite = await makeValidInvite({
      nonce: BigInt(404),
      expiry: T0_SEC + BigInt(30 * 86_400),
    });
    const tooLong = await handleRelayPost({
      dryRun: true,
      ip: "203.0.113.10",
      body: {
        action: "createProfile",
        args: { user: USER.address, metadataURI: PREVIEW_METADATA_URI },
        invite: longExpiryInvite,
      },
      deps: {
        chainId: SEPOLIA,
        env: enabledEnv(),
        nowMs: () => T0_MS,
        isSignerConfigured: () => true,
        getSigner: async () => RELAYER,
        getPublicClient: () => client,
        limitStore,
        fetchInviterCreatedAt: async () => TEN_DAYS_AGO,
      },
    });
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) expect(tooLong.status).toBe(403);

    // Claim createProfile drip with invite nonce 500
    const invite = await makeValidInvite({ nonce: BigInt(500) });
    const sig1 = await signGasDrip({
      action: "createProfile",
      maxDripWei: BigInt("1000000000000000"),
      nonce: BigInt(5001),
    });
    const first = await handleRelayPost({
      dryRun: false,
      ip: "203.0.113.10",
      body: {
        action: "createProfile",
        args: { user: USER.address, metadataURI: PREVIEW_METADATA_URI },
        invite,
        maxDripWei: "1000000000000000",
        nonce: "5001",
        ...sig1,
      },
      deps: {
        chainId: SEPOLIA,
        env: enabledEnv(),
        nowMs: () => T0_MS,
        isSignerConfigured: () => true,
        getSigner: async () => RELAYER,
        getPublicClient: () => client,
        limitStore,
        fetchInviterCreatedAt: async () => TEN_DAYS_AGO,
        rebroadcast: { enabled: false },
      },
    });
    expect(first.ok).toBe(true);

    // Even after user creates profile and sweeps leftover ETH to 0, trying acceptInvite
    // with the EXACT SAME invite nonce 500 is rejected with 403!
    const clientWithProfile = createMockPublicClient({
      profileIds: {
        [INVITER.address.toLowerCase()]: BigInt(1),
        [USER.address.toLowerCase()]: BigInt(2),
      },
    });
    const secondDry = await handleRelayPost({
      dryRun: true,
      ip: "203.0.113.10",
      body: {
        action: "acceptInvite",
        args: { invitee: USER.address, ...invite },
      },
      deps: {
        chainId: SEPOLIA,
        env: enabledEnv(),
        nowMs: () => T0_MS + 120_000,
        isSignerConfigured: () => true,
        getSigner: async () => RELAYER,
        getPublicClient: () => clientWithProfile,
        limitStore,
        fetchInviterCreatedAt: async () => TEN_DAYS_AGO,
      },
    });
    expect(secondDry.ok).toBe(false);
    if (!secondDry.ok) {
      expect(secondDry.status).toBe(403);
      expect(secondDry.body.error.message).toMatch(/already been claimed/i);
    }
  });

  it("rejects submit with 409 when live gas price rises above signed maxDripWei", async () => {
    const client = createMockPublicClient({
      maxFeePerGas: BigInt(10_000_000_000), // 10 gwei -> drip ~0.00675 ETH
    });
    const invite = await makeValidInvite();
    const lowCap = BigInt("100000000000000"); // 0.0001 ETH
    const sig = await signGasDrip({
      action: "createProfile",
      maxDripWei: lowCap,
      nonce: BigInt(12),
    });

    const res = await handleRelayPost({
      dryRun: false,
      ip: "203.0.113.10",
      body: {
        action: "createProfile",
        args: { user: USER.address, metadataURI: PREVIEW_METADATA_URI },
        invite,
        maxDripWei: lowCap.toString(),
        nonce: "12",
        ...sig,
      },
      deps: {
        chainId: SEPOLIA,
        env: enabledEnv(),
        nowMs: () => T0_MS,
        isSignerConfigured: () => true,
        getSigner: async () => RELAYER,
        getPublicClient: () => client,
        limitStore: new RelayLimitStore(readRelayLimitConfig(enabledEnv())),
        fetchInviterCreatedAt: async () => TEN_DAYS_AGO,
      },
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(409);
    expect(client.sentRawTxs).toHaveLength(0);
  });

  it("supports standalone acceptInvite drip for an existing profile holder with 0 ETH and rejects wrong signer", async () => {
    const client = createMockPublicClient({
      profileIds: {
        [INVITER.address.toLowerCase()]: BigInt(1),
        [USER.address.toLowerCase()]: BigInt(2),
      },
    });
    const invite = await makeValidInvite({ nonce: BigInt(5) });
    const limitStore = new RelayLimitStore(readRelayLimitConfig(enabledEnv()));
    const deps = {
      chainId: SEPOLIA,
      env: enabledEnv(),
      nowMs: () => T0_MS,
      generateNonce: () => BigInt(888),
      isSignerConfigured: () => true,
      getSigner: async () => RELAYER,
      getPublicClient: () => client,
      limitStore,
      fetchInviterCreatedAt: async () => TEN_DAYS_AGO,
      rebroadcast: { enabled: false },
    };

    const dry = await handleRelayPost({
      dryRun: true,
      ip: "203.0.113.10",
      body: {
        action: "acceptInvite",
        args: {
          invitee: USER.address,
          ...invite,
        },
      },
      deps,
    });
    expect(dry.ok).toBe(true);
    if (!dry.ok || !("maxDripWei" in dry.body)) throw new Error("Expected dryRun");
    expect(dry.body.includesAcceptInvite).toBe(false);

    // Wrong signer rejected before touching limits
    const badSig = await signGasDrip({
      signer: OTHER,
      action: "acceptInvite",
      maxDripWei: BigInt(dry.body.maxDripWei),
      nonce: BigInt(dry.body.nonce),
    });
    const rejected = await handleRelayPost({
      dryRun: false,
      ip: "203.0.113.10",
      body: {
        action: "acceptInvite",
        args: { invitee: USER.address, ...invite },
        maxDripWei: dry.body.maxDripWei,
        nonce: dry.body.nonce,
        ...badSig,
      },
      deps,
    });
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.status).toBe(403);

    // Valid signer succeeds
    const goodSig = await signGasDrip({
      signer: USER,
      action: "acceptInvite",
      maxDripWei: BigInt(dry.body.maxDripWei),
      nonce: BigInt(dry.body.nonce),
    });
    const ok = await handleRelayPost({
      dryRun: false,
      ip: "203.0.113.10",
      body: {
        action: "acceptInvite",
        args: { invitee: USER.address, ...invite },
        maxDripWei: dry.body.maxDripWei,
        nonce: dry.body.nonce,
        ...goodSig,
      },
      deps,
    });
    expect(ok.ok).toBe(true);
    expect(client.sentRawTxs).toHaveLength(1);
  });

  it("rolls back guards on definitive pre-broadcast RPC rejection, but KEEPS guards held on ambiguous network timeout", async () => {
    const definitiveClient = createMockPublicClient({
      sendRawTransaction: async () => {
        throw new Error("replacement transaction underpriced");
      },
    });
    const limitStore = new RelayLimitStore(readRelayLimitConfig(enabledEnv()));
    const invite = await makeValidInvite({ nonce: BigInt(33) });
    const sig = await signGasDrip({
      action: "createProfile",
      maxDripWei: BigInt("1000000000000000"),
      nonce: BigInt(333),
    });

    const res = await handleRelayPost({
      dryRun: false,
      ip: "203.0.113.10",
      body: {
        action: "createProfile",
        args: { user: USER.address, metadataURI: PREVIEW_METADATA_URI },
        invite,
        maxDripWei: "1000000000000000",
        nonce: "333",
        ...sig,
      },
      deps: {
        chainId: SEPOLIA,
        env: enabledEnv(),
        nowMs: () => T0_MS,
        isSignerConfigured: () => true,
        getSigner: async () => RELAYER,
        getPublicClient: () => definitiveClient,
        limitStore,
        fetchInviterCreatedAt: async () => TEN_DAYS_AGO,
        rebroadcast: { enabled: false },
      },
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(503);
    expect(limitStore.spentBudgetWei(T0_MS)).toBe(BigInt(0));
    expect(
      limitStore.hasDrippedInvite({
        chainId: SEPOLIA,
        inviter: INVITER.address,
        inviteNonce: BigInt(33),
        now: T0_MS,
      }),
    ).toBe(false);
    expect(
      limitStore.hasConsumedClaimNonce({
        chainId: SEPOLIA,
        recipient: USER.address,
        nonce: BigInt(333),
        now: T0_MS,
      }),
    ).toBe(false);
    expect(
      limitStore.checkActionLimits({
        action: "createProfile",
        ip: "203.0.113.10",
        user: USER.address,
        inviter: INVITER.address,
        now: T0_MS,
      }).ok,
    ).toBe(true);

    // Ambiguous RPC timeout: do NOT roll back guards (prevents double-drip on retry)
    const timeoutClient = createMockPublicClient({
      sendRawTransaction: async () => {
        throw new Error("The request timed out");
      },
    });
    const timeoutRes = await handleRelayPost({
      dryRun: false,
      ip: "203.0.113.10",
      body: {
        action: "createProfile",
        args: { user: USER.address, metadataURI: PREVIEW_METADATA_URI },
        invite,
        maxDripWei: "1000000000000000",
        nonce: "333",
        ...sig,
      },
      deps: {
        chainId: SEPOLIA,
        env: enabledEnv(),
        nowMs: () => T0_MS,
        isSignerConfigured: () => true,
        getSigner: async () => RELAYER,
        getPublicClient: () => timeoutClient,
        limitStore,
        fetchInviterCreatedAt: async () => TEN_DAYS_AGO,
        rebroadcast: { enabled: false },
      },
    });
    expect(timeoutRes.ok).toBe(false);
    if (!timeoutRes.ok) expect(timeoutRes.status).toBe(503);
    expect(limitStore.spentBudgetWei(T0_MS)).toBeGreaterThan(BigInt(0));
    expect(
      limitStore.hasDrippedInvite({
        chainId: SEPOLIA,
        inviter: INVITER.address,
        inviteNonce: BigInt(33),
        now: T0_MS,
      }),
    ).toBe(true);
    expect(
      limitStore.hasConsumedClaimNonce({
        chainId: SEPOLIA,
        recipient: USER.address,
        nonce: BigInt(333),
        now: T0_MS,
      }),
    ).toBe(true);
  });
});
