import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAddress, type Hex } from "viem";
import { SocietyProtocolBadgesABI } from "@/abis/SocietyProtocolBadges";
import { contracts } from "@/consts/contracts";
import { PREVIEW_METADATA_URI } from "@/lib/payment-label";

const {
  writeContractAsyncMock,
  signTypedDataAsyncMock,
  submitAccountWriteMock,
  enqueueSnackbarMock,
  closeSnackbarMock,
  dryRunRelayMock,
  submitRelayedCallMock,
  effectCallbacks,
} = vi.hoisted(() => ({
  writeContractAsyncMock: vi.fn(),
  signTypedDataAsyncMock: vi.fn(),
  submitAccountWriteMock: vi.fn(),
  enqueueSnackbarMock: vi.fn(),
  closeSnackbarMock: vi.fn(),
  dryRunRelayMock: vi.fn(),
  submitRelayedCallMock: vi.fn(),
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
const RELAY_TX_HASH = `0x${"ab".repeat(32)}` as Hex;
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
    submitRelayedCall: submitRelayedCallMock,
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
  dryRunRelayMock.mockResolvedValue({
    chainId: SEPOLIA,
    nonce: BigInt(0),
    deadlineMaxSeconds: 600,
    isContractSigner: false,
  });
  submitRelayedCallMock.mockResolvedValue({ hash: RELAY_TX_HASH });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("useTransaction relay sponsorship integration", () => {
  it("stays wallet-paid and never calls /api/relay when NEXT_PUBLIC_SPONSORSHIP_ENABLED is off", async () => {
    vi.stubEnv("NEXT_PUBLIC_SPONSORSHIP_ENABLED", "false");

    const tx = runHook({ preview: CREATE_PROFILE_PARAMS });
    expect(tx.routeKind).toBe("owner");

    await tx.execute(CREATE_PROFILE_PARAMS);

    expect(dryRunRelayMock).not.toHaveBeenCalled();
    expect(signTypedDataAsyncMock).not.toHaveBeenCalled();
    expect(submitRelayedCallMock).not.toHaveBeenCalled();
    expect(submitAccountWriteMock).toHaveBeenCalledTimes(1);
  });

  it("shows routeKind='sponsored' only after dryRun succeeds and relays via signTypedData + POST /api/relay", async () => {
    vi.stubEnv("NEXT_PUBLIC_SPONSORSHIP_ENABLED", "true");

    // First render before dryRun completes: never prematurely says "sponsored"
    const initial = runHook({ preview: CREATE_PROFILE_PARAMS });
    expect(initial.routeKind).toBeUndefined();
    expect(initial.gasLoading).toBe(true);

    // Execute sponsored path
    await initial.execute(CREATE_PROFILE_PARAMS);

    expect(dryRunRelayMock).toHaveBeenCalledTimes(1);
    expect(signTypedDataAsyncMock).toHaveBeenCalledTimes(1);
    expect(submitRelayedCallMock).toHaveBeenCalledTimes(1);
    expect(submitAccountWriteMock).not.toHaveBeenCalled();
    // txHash state (index 1) set to the relayed hash
    expect(stateValues[1]).toBe(RELAY_TX_HASH);
  });

  it("falls back cleanly to wallet-paid when dryRun refuses BEFORE signing", async () => {
    vi.stubEnv("NEXT_PUBLIC_SPONSORSHIP_ENABLED", "true");
    dryRunRelayMock.mockRejectedValueOnce(
      new SponsorshipUnavailableError(new Error("Rate limit reached")),
    );

    const tx = runHook({ preview: CREATE_PROFILE_PARAMS });
    await tx.execute(CREATE_PROFILE_PARAMS);

    expect(dryRunRelayMock).toHaveBeenCalledTimes(1);
    expect(signTypedDataAsyncMock).not.toHaveBeenCalled();
    expect(submitRelayedCallMock).not.toHaveBeenCalled();
    expect(submitAccountWriteMock).toHaveBeenCalledTimes(1);
    expect(stateValues[1]).toBe(WALLET_TX_HASH);
  });

  it("NEVER auto-pays if /api/relay fails AFTER signTypedDataAsync resolved", async () => {
    vi.stubEnv("NEXT_PUBLIC_SPONSORSHIP_ENABLED", "true");
    submitRelayedCallMock.mockRejectedValueOnce(
      new Error("Failed to broadcast sponsored transaction"),
    );
    const onError = vi.fn();

    const tx = runHook({ preview: CREATE_PROFILE_PARAMS, onError });
    await tx.execute(CREATE_PROFILE_PARAMS);

    expect(dryRunRelayMock).toHaveBeenCalledTimes(1);
    expect(signTypedDataAsyncMock).toHaveBeenCalledTimes(1);
    expect(submitRelayedCallMock).toHaveBeenCalledTimes(1);
    // CRITICAL INVARIANT: wallet-paid submitAccountWrite MUST NOT be called!
    expect(submitAccountWriteMock).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(stateValues[0]).toBe("error");
  });

  it("NEVER falls back to wallet-paid when the user rejects signTypedDataAsync", async () => {
    vi.stubEnv("NEXT_PUBLIC_SPONSORSHIP_ENABLED", "true");
    signTypedDataAsyncMock.mockRejectedValueOnce(
      new Error("User rejected the request"),
    );
    const onError = vi.fn();

    const tx = runHook({ preview: CREATE_PROFILE_PARAMS, onError });
    await tx.execute(CREATE_PROFILE_PARAMS);

    expect(signTypedDataAsyncMock).toHaveBeenCalledTimes(1);
    expect(submitRelayedCallMock).not.toHaveBeenCalled();
    expect(submitAccountWriteMock).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(stateValues[0]).toBe("error");
  });
});
