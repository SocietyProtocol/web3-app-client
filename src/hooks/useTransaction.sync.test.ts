import { describe, expect, it, vi } from "vitest";

/**
 * Which options useTransaction gives useWaitForSubgraphSync. The hook's body
 * is run once as a plain function, with React's hooks reduced to their first
 * render and no effects, and with every wallet and network module stubbed.
 */
const { syncCalls } = vi.hoisted(() => ({
  syncCalls: [] as Array<[unknown, { enabled?: boolean } | undefined]>,
}));

vi.mock("@/hooks/useWaitForSubgraphSync", () => ({
  useWaitForSubgraphSync: (targetBlock: unknown, options?: { enabled?: boolean }) => {
    syncCalls.push([targetBlock, options]);
    return { isSynced: false, isWaiting: false, isTimeout: false };
  },
}));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: <T,>(initial: T | (() => T)) => [
    typeof initial === "function" ? (initial as () => T)() : initial,
    () => {},
  ],
  useRef: <T,>(current: T) => ({ current }),
  useMemo: <T,>(factory: () => T) => factory(),
  useCallback: <T,>(callback: T) => callback,
  useEffect: () => {},
  useId: () => "probe",
}));
vi.mock("wagmi", () => ({
  useChainId: () => 11155111,
  useSimulateContract: () => ({}),
  useWaitForTransactionReceipt: () => ({ data: { blockNumber: BigInt(7) } }),
  useWriteContract: () => ({ writeContractAsync: vi.fn(), isPending: false }),
}));
vi.mock("wagmi/actions", () => ({ getPublicClient: vi.fn() }));
vi.mock("notistack", () => ({
  useSnackbar: () => ({ enqueueSnackbar: vi.fn(), closeSnackbar: vi.fn() }),
}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));
vi.mock("@/hooks/useEstimateGas", () => ({ useEstimateGas: () => ({}) }));
vi.mock("@/hooks/useExplorerLinkBuilder", () => ({ useExplorerLinkBuilder: () => vi.fn() }));
vi.mock("@/hooks/useOutpostAccount", () => ({ useOutpostAccount: () => ({}) }));
vi.mock("@/hooks/useOutpostRouting", () => ({
  useOutpostRouting: () => ({ route: undefined, isLoading: false }),
}));
vi.mock("@/lib/account-executor", () => ({}));
vi.mock("@/lib/account-capabilities", () => ({}));
vi.mock("@/lib/send-sponsored-user-operation", () => ({}));
vi.mock("@/lib/outpost-routing", () => ({}));
vi.mock("@/lib/payment-label", () => ({ routeKindAfterRefusal: () => undefined }));
vi.mock("@/lib/outpost-send", () => ({}));
vi.mock("@/lib/owner-pays", () => ({}));
vi.mock("@/lib/owner-wallet", () => ({}));
vi.mock("@/lib/transaction-notices", () => ({}));
vi.mock("@/lib/wagmi", () => ({ wagmiConfig: {} }));
vi.mock("@/utils/errors", () => ({}));

import { useTransaction } from "./useTransaction";

// Called outside a component on purpose (see above); the alias keeps the
// rules of hooks from mistaking this for a render.
const runHookBody = useTransaction;

function optionsFor(waitForSync: boolean | undefined) {
  syncCalls.length = 0;
  runHookBody(waitForSync === undefined ? {} : { waitForSync });
  expect(syncCalls).toHaveLength(1);
  return syncCalls[0];
}

describe("useTransaction's wait for the subgraph", () => {
  it("polls the subgraph for a write that waits for it", () => {
    expect(optionsFor(true)).toEqual([BigInt(7), { enabled: true }]);
    expect(optionsFor(undefined)).toEqual([BigInt(7), { enabled: true }]);
  });

  it("does not poll the subgraph for a write that does not wait for it", () => {
    expect(optionsFor(false)).toEqual([BigInt(7), { enabled: false }]);
  });
});
