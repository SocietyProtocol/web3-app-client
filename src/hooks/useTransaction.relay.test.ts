import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAddress, type Hex } from "viem";
import { SocietyProtocolBadgesABI } from "@/abis/SocietyProtocolBadges";
import { contracts } from "@/consts/contracts";
import { PREVIEW_METADATA_URI } from "@/lib/payment-label";

const {
  writeContractAsyncMock,
  signTypedDataAsyncMock,
  submitAccountWriteMock,
  waitForGasDripConfirmationMock,
  enqueueSnackbarMock,
  closeSnackbarMock,
  dryRunRelayMock,
  submitGasDripMock,
  effectCallbacks,
} = vi.hoisted(() => ({
  writeContractAsyncMock: vi.fn(),
  signTypedDataAsyncMock: vi.fn(),
  submitAccountWriteMock: vi.fn(),
  waitForGasDripConfirmationMock: vi.fn(),
  enqueueSnackbarMock: vi.fn(),
  closeSnackbarMock: vi.fn(),
  dryRunRelayMock: vi.fn(),
  submitGasDripMock: vi.fn(),
  effectCallbacks: [] as Array<() => void | (() => void)>,
}));

let stateValues: unknown[] = [];
let stateCursor = 0;

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: <T,>(initial: T | (() => T)) => {
    const idx = stateCursor++;
    if (!(idx in stateValues)) {
      stateValues[idx] =
        typeof initial === "function" ? (initial as () => T)() : initial;
    }
    const setter = vi.fn((next: T | ((prev: T) => T)) => {
      stateValues[idx] =
        typeof next === "function"
          ? (next as (prev: T) => T)(stateValues[idx] as T)
          : next;
    });
    return [stateValues[idx] as T, setter];
  },
  useRef: <T,>(current: T) => ({ current }),
  useMemo: <T,>(factory: () => T) => factory(),
  useCallback: <T,>(callback: T) => callback,
  useEffect: (cb: () => void | (() => void)) => {
    effectCallbacks.push(cb);
  },
  useId: () => "relay-test",
}));

const USER = getAddress("0x1111111111111111111111111111111111111111");
const SEPOLIA = 11155111;
const BADGES = contracts.badges.sepolia;
const DRIP_TX_HASH = `0x${"ab".repeat(32)}` as Hex;
const WALLET_TX_HASH = `0x${"cd".repeat(32)}` as Hex;
const USER_SIG = `0x${"12".repeat(65)}` as Hex;

vi.mock("wagmi", () => ({
  useAccount: () => ({ address: USER }),
  useChainId: () => SEPOLIA,
  useSignTypedData: () => ({
    signTypedDataAsync: signTypedDataAsyncMock,
    isPending: false,
  }),
  useSimulateContract: () => ({
    isError: false,
    error: null,
    isFetching: false,
    isLoading: false,
    isSuccess: true,
  }),
  useWaitForTransactionReceipt: () => ({
    isFetched: false,
    isLoading: false,
    status: "pending",
    data: undefined,
  }),
  useWriteContract: () => ({
    writeContractAsync: writeContractAsyncMock,
    isPending: false,
  }),
}));

vi.mock("notistack", () => ({
  useSnackbar: () => ({
    enqueueSnackbar: enqueueSnackbarMock,
    closeSnackbar: closeSnackbarMock,
  }),
}));

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

vi.mock("@/hooks/useWaitForSubgraphSync", () => ({
  useWaitForSubgraphSync: () => ({
    isSynced: false,
    isWaiting: false,
    isTimeout: false,
  }),
}));

vi.mock("@/hooks/useEstimateGas", () => ({
  useEstimateGas: () => ({
    totalUsd: BigInt(100_000),
    isLoading: false,
    isError: false,
  }),
}));

vi.mock("@/hooks/useExplorerLinkBuilder", () => ({
  useExplorerLinkBuilder: () => () => "https://sepolia.etherscan.io/tx/0x",
}));

vi.mock("@/lib/account-executor", () => ({
  sendContractCall: vi.fn(),
  waitForGasDripConfirmation: waitForGasDripConfirmationMock,
  walletSupportsSendCalls: vi.fn(async () => false),
}));

vi.mock("@/lib/account-capabilities", () => ({
  submitAccountWrite: submitAccountWriteMock,
}));

vi.mock("@/lib/relay-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/relay-client")>();
  return {
    ...actual,
    dryRunRelay: dryRunRelayMock,
    submitGasDrip: submitGasDripMock,
  };
});

import { useTransaction } from "@/hooks/useTransaction";
import { SponsorshipUnavailableError } from "@/lib/sponsorship-errors";

const runHook = useTransaction;

const CREATE_PROFILE_PARAMS = {
  address: BADGES,
  abi: SocietyProtocolBadgesABI,
  functionName: "createProfile",
  args: [PREVIEW_METADATA_URI],
};

beforeEach(() => {
  stateValues = [];
  stateCursor = 0;
  effectCallbacks.length = 0;
  vi.clearAllMocks();
  submitAccountWriteMock.mockResolvedValue(WALLET_TX_HASH);
  signTypedDataAsyncMock.mockResolvedValue(USER_SIG);
  waitForGasDripConfirmationMock.mockResolvedValue(undefined);
  dryRunRelayMock.mockResolvedValue({
    chainId: SEPOLIA,
    dripWei: BigInt("200000000000000"),
    maxDripWei: BigInt("250000000000000"),
    requiredWei: BigInt("200000000000000"),
    userBalanceWei: BigInt(0),
    nonce: BigInt(42),
    deadlineMaxSeconds: 600,
    includesAcceptInvite: true,
    isContractSigner: false,
  });
  submitGasDripMock.mockResolvedValue({
    hash: DRIP_TX_HASH,
    dripWei: "200000000000000",
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("useTransaction gas-drip sponsorship integration", () => {
  it("runs dryRun -> GasDrip signTypedData -> submitGasDrip -> waitForGasDripConfirmation -> V1 contract write", async () => {
    vi.stubEnv("NEXT_PUBLIC_SPONSORSHIP_ENABLED", "true");

    const order: string[] = [];
    dryRunRelayMock.mockImplementationOnce(async () => {
      order.push("dryRun");
      return {
        chainId: SEPOLIA,
        dripWei: BigInt("200000000000000"),
        maxDripWei: BigInt("250000000000000"),
        requiredWei: BigInt("200000000000000"),
        userBalanceWei: BigInt(0),
        nonce: BigInt(42),
        deadlineMaxSeconds: 600,
        includesAcceptInvite: true,
        isContractSigner: false,
      };
    });
    signTypedDataAsyncMock.mockImplementationOnce(async () => {
      order.push("signGasDrip");
      return USER_SIG;
    });
    submitGasDripMock.mockImplementationOnce(async () => {
      order.push("submitGasDrip");
      return { hash: DRIP_TX_HASH, dripWei: "200000000000000" };
    });
    waitForGasDripConfirmationMock.mockImplementationOnce(async () => {
      order.push("waitForDrip");
    });
    submitAccountWriteMock.mockImplementationOnce(async () => {
      order.push("v1Write");
      return WALLET_TX_HASH;
    });

    const tx = runHook(CREATE_PROFILE_PARAMS);
    await tx.execute();

    expect(order).toEqual([
      "dryRun",
      "signGasDrip",
      "submitGasDrip",
      "waitForDrip",
      "v1Write",
    ]);
    expect(waitForGasDripConfirmationMock).toHaveBeenCalledWith(
      DRIP_TX_HASH,
      SEPOLIA,
      {
        recipient: USER,
        expectedMinBalanceWei: BigInt("200000000000000"),
      },
    );
    expect(submitGasDripMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "createProfile",
        maxDripWei: "250000000000000",
        nonce: "42",
        signature: USER_SIG,
      }),
    );
    expect(enqueueSnackbarMock).toHaveBeenCalledWith(
      "Gas received! Please confirm the transaction in your wallet",
      expect.objectContaining({ variant: "info" }),
    );
  });

  it("falls back cleanly to wallet-paid write when dry-run refuses before signature (e.g. wallet already has ETH)", async () => {
    vi.stubEnv("NEXT_PUBLIC_SPONSORSHIP_ENABLED", "true");
    dryRunRelayMock.mockRejectedValueOnce(
      new SponsorshipUnavailableError(
        new Error("Wallet already has enough ETH for gas"),
      ),
    );

    const tx = runHook(CREATE_PROFILE_PARAMS);
    await tx.execute();

    expect(signTypedDataAsyncMock).not.toHaveBeenCalled();
    expect(submitGasDripMock).not.toHaveBeenCalled();
    expect(waitForGasDripConfirmationMock).not.toHaveBeenCalled();
    expect(submitAccountWriteMock).toHaveBeenCalledTimes(1);
  });

  it("NEVER auto-opens wallet-paid tx when user rejects the GasDrip signature prompt", async () => {
    vi.stubEnv("NEXT_PUBLIC_SPONSORSHIP_ENABLED", "true");
    const userRejected = Object.assign(new Error("User rejected the request"), {
      code: 4001,
    });
    signTypedDataAsyncMock.mockRejectedValueOnce(userRejected);

    const onError = vi.fn();
    const tx = runHook({ ...CREATE_PROFILE_PARAMS, onError });
    await tx.execute();

    expect(submitGasDripMock).not.toHaveBeenCalled();
    expect(submitAccountWriteMock).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(userRejected);
  });

  it("NEVER auto-opens wallet-paid tx when POST /api/relay or drip confirmation fails AFTER signing", async () => {
    vi.stubEnv("NEXT_PUBLIC_SPONSORSHIP_ENABLED", "true");
    submitGasDripMock.mockRejectedValueOnce(
      new Error("Sponsorship spending limit reached"),
    );

    const onError = vi.fn();
    const tx = runHook({ ...CREATE_PROFILE_PARAMS, onError });
    await tx.execute();

    expect(signTypedDataAsyncMock).toHaveBeenCalledTimes(1);
    expect(submitGasDripMock).toHaveBeenCalledTimes(1);
    expect(submitAccountWriteMock).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("NEVER auto-opens wallet-paid tx if the drip tx fails on-chain", async () => {
    vi.stubEnv("NEXT_PUBLIC_SPONSORSHIP_ENABLED", "true");
    waitForGasDripConfirmationMock.mockRejectedValueOnce(
      new Error("Sponsored gas transfer failed on-chain. Please try again."),
    );

    const onError = vi.fn();
    const tx = runHook({ ...CREATE_PROFILE_PARAMS, onError });
    await tx.execute();

    expect(submitAccountWriteMock).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("bypasses /api/relay completely for repeatable actions like updateProfileURI", async () => {
    vi.stubEnv("NEXT_PUBLIC_SPONSORSHIP_ENABLED", "true");

    const tx = runHook({
      address: BADGES,
      abi: SocietyProtocolBadgesABI,
      functionName: "updateProfileURI",
      args: [BigInt(1), PREVIEW_METADATA_URI],
    });
    await tx.execute();

    expect(dryRunRelayMock).not.toHaveBeenCalled();
    expect(signTypedDataAsyncMock).not.toHaveBeenCalled();
    expect(submitGasDripMock).not.toHaveBeenCalled();
    expect(submitAccountWriteMock).toHaveBeenCalledTimes(1);
  });

  it("uses wallet-paid path directly when NEXT_PUBLIC_SPONSORSHIP_ENABLED is not true", async () => {
    vi.stubEnv("NEXT_PUBLIC_SPONSORSHIP_ENABLED", "false");

    const tx = runHook(CREATE_PROFILE_PARAMS);
    await tx.execute();

    expect(dryRunRelayMock).not.toHaveBeenCalled();
    expect(signTypedDataAsyncMock).not.toHaveBeenCalled();
    expect(submitAccountWriteMock).toHaveBeenCalledTimes(1);
  });
});
