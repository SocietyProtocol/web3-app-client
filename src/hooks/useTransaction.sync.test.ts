import { beforeEach, describe, expect, it, vi } from "vitest";

// Render-free check of how useTransaction wires the subgraph sync poller:
// React's hooks are replaced with plain stand-ins and every other hook the
// transaction hook uses is stubbed.
const { syncHook } = vi.hoisted(() => ({
  syncHook: vi.fn(() => ({
    isSynced: false,
    isWaiting: false,
    isTimeout: false,
  })),
}));

vi.mock("react", () => ({
  useState: (initial: unknown) => [initial, () => {}],
  useRef: (initial: unknown) => ({ current: initial }),
  useMemo: (factory: () => unknown) => factory(),
  useCallback: (callback: unknown) => callback,
  useEffect: () => {},
  useId: () => "id",
}));
vi.mock("wagmi", () => ({
  useChainId: () => 1,
  useSimulateContract: () => ({}),
  useWaitForTransactionReceipt: () => ({ data: { blockNumber: BigInt(123) } }),
  useWriteContract: () => ({ writeContractAsync: vi.fn(), isPending: false }),
}));
vi.mock("notistack", () => ({
  useSnackbar: () => ({ enqueueSnackbar: vi.fn(), closeSnackbar: vi.fn() }),
}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));
vi.mock("@mui/material", () => ({ IconButton: {}, Link: {}, Tooltip: {} }));
vi.mock("@mui/icons-material/OpenInNew", () => ({ default: {} }));
vi.mock("@mui/icons-material/CloseOutlined", () => ({ default: {} }));
vi.mock("@/hooks/useWaitForSubgraphSync", () => ({
  useWaitForSubgraphSync: syncHook,
}));
vi.mock("@/hooks/useEstimateGas", () => ({ useEstimateGas: () => ({}) }));
vi.mock("@/hooks/useExplorerLinkBuilder", () => ({
  useExplorerLinkBuilder: () => () => "",
}));
vi.mock("@/utils/errors", () => ({ parseErrorMessage: () => "" }));
vi.mock("./useStableArray", () => ({ useStableArray: (a: unknown) => a }));
vi.mock("@/lib/account-executor", () => ({
  sendContractCall: vi.fn(),
  walletSupportsSendCalls: vi.fn(),
}));
vi.mock("@/lib/account-capabilities", () => ({ submitAccountWrite: vi.fn() }));

import { useTransaction } from "./useTransaction";

describe("useTransaction subgraph sync", () => {
  beforeEach(() => syncHook.mockClear());

  it("does not poll the subgraph when waitForSync is false", () => {
    useTransaction({ waitForSync: false });

    expect(syncHook).toHaveBeenCalledWith(
      BigInt(123),
      expect.objectContaining({ enabled: false }),
    );
  });

  it("polls the subgraph by default", () => {
    useTransaction();

    const [block, options] = syncHook.mock.calls[0] as unknown as [
      bigint,
      { enabled?: boolean } | undefined,
    ];
    expect(block).toBe(BigInt(123));
    expect(options?.enabled ?? true).toBe(true);
  });
});
