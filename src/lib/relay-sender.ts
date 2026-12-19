import "server-only";

import {
  type Address,
  type Chain,
  type Hex,
  type LocalAccount,
  type PublicClient,
  type TransactionSerializableEIP1559,
  createPublicClient,
  http,
} from "viem";
import { mainnet, sepolia } from "wagmi/chains";
import { feeWithinSponsorshipCaps } from "@/lib/sponsorship-policy";
import { serverRpcUrl } from "@/lib/server-rpc";

export const RELAY_RPC_TIMEOUT_MS = 20_000;
export const DEFAULT_NONCE_STALE_RESET_MS = 120_000;
const DEFAULT_WATCHER_POLL_MS = 15_000;
const DEFAULT_WATCHER_BUMP_AFTER_MS = 30_000;
const DEFAULT_WATCHER_MAX_BUMPS = 3;
const FEE_BUMP_NUMERATOR = BigInt(115);
const FEE_BUMP_DENOMINATOR = BigInt(100);

type NonceState = {
  tail: Promise<void>;
  nextNonce: number | undefined;
  lastBroadcastAt: number | undefined;
};

const nonceStates = new Map<string, NonceState>();

function stateKey(chainId: number, address: Address): string {
  return `${chainId}:${address.toLowerCase()}`;
}

function getNonceState(chainId: number, address: Address): NonceState {
  const key = stateKey(chainId, address);
  let state = nonceStates.get(key);
  if (!state) {
    state = {
      tail: Promise.resolve(),
      nextNonce: undefined,
      lastBroadcastAt: undefined,
    };
    nonceStates.set(key, state);
  }
  return state;
}

/**
 * Serializes all nonce-consuming operations for `(chainId, address)` within
 * this Node process. Always releases the lock in `finally`.
 */
export async function withRelayerNonceMutex<T>(
  chainId: number,
  address: Address,
  fn: (state: {
    nextNonce: number | undefined;
    lastBroadcastAt: number | undefined;
  }) => Promise<T>,
): Promise<T> {
  const state = getNonceState(chainId, address);
  const previous = state.tail;
  let releaseLock!: () => void;
  state.tail = new Promise<void>((resolve) => {
    releaseLock = resolve;
  });

  await previous;
  try {
    return await fn(state);
  } finally {
    releaseLock();
  }
}

export function resetRelayerNonceState(): void {
  nonceStates.clear();
}

export function chainForId(chainId: number): Chain {
  if (chainId === mainnet.id) return mainnet;
  if (chainId === sepolia.id) return sepolia;
  throw new Error(`Unsupported relay chainId: ${chainId}`);
}

export function createRelayPublicClient(chainId: number): PublicClient {
  const url = serverRpcUrl(chainId);
  if (!url) {
    throw new Error(`No server RPC URL configured for chainId ${chainId}`);
  }
  return createPublicClient({
    chain: chainForId(chainId),
    transport: http(url, { timeout: RELAY_RPC_TIMEOUT_MS }),
  });
}

export type RebroadcastOptions = {
  enabled?: boolean;
  pollIntervalMs?: number;
  bumpAfterMs?: number;
  maxBumps?: number;
  /**
   * Optional incremental daily budget reservation for fee bumps.
   * Returns a release handle if approved, or `null` if budget is exhausted.
   */
  reserveBumpBudget?: (extraWei: bigint) => (() => void) | null;
};

export type SendRelayedTxParams = {
  chainId: number;
  account: LocalAccount;
  publicClient: Pick<
    PublicClient,
    "getTransactionCount" | "sendRawTransaction" | "getTransactionReceipt"
  >;
  to: Address;
  data?: Hex;
  value?: bigint;
  gas: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  rebroadcast?: RebroadcastOptions;
  /** Clock override for deterministic testing. */
  nowMs?: () => number;
  /** Window after which a tracked nonce ahead of pendingNonce is reset. */
  nonceStaleResetMs?: number;
};

function bumpFee(current: bigint): bigint {
  const bumped = (current * FEE_BUMP_NUMERATOR) / FEE_BUMP_DENOMINATOR;
  return bumped > current ? bumped : current + BigInt(1);
}

function isNonceError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? "");
  return /nonce too low|already known|replacement transaction underpriced|nonce has already been used/i.test(
    msg,
  );
}

/**
 * Returns true ONLY when the RPC node definitively rejected the transaction
 * before accepting it into the mempool (JSON-RPC validation/execution error),
 * NOT on ambiguous transport timeouts or socket resets where the node may have
 * already broadcast the ETH drip.
 */
export function isDefinitivePreBroadcastError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? "");
  if (
    /timeout|timed out|abort|econnreset|econnrefused|etimedout|socket|network|fetch failed|502|503|504/i.test(
      msg,
    )
  ) {
    return false;
  }
  if (
    /nonce too low|replacement transaction underpriced|insufficient funds|intrinsic gas too low|max fee per gas less than block base fee|transaction underpriced|invalid sender|oversized data|execution reverted/i.test(
      msg,
    )
  ) {
    return true;
  }
  if (error && typeof error === "object") {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "number" && (code === -32000 || code === -32602 || code === -32003)) {
      return true;
    }
  }
  return false;
}

function startRebroadcastWatcher(params: {
  chainId: number;
  account: LocalAccount;
  publicClient: Pick<
    PublicClient,
    "getTransactionCount" | "sendRawTransaction" | "getTransactionReceipt"
  >;
  to: Address;
  data: Hex;
  value: bigint;
  gas: bigint;
  nonce: number;
  initialHash: Hex;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  options: RebroadcastOptions;
  nowMs: () => number;
  onUnminedExit: () => void;
}): void {
  if (params.options.enabled === false) return;

  const pollIntervalMs =
    params.options.pollIntervalMs ?? DEFAULT_WATCHER_POLL_MS;
  const bumpAfterMs =
    params.options.bumpAfterMs ?? DEFAULT_WATCHER_BUMP_AFTER_MS;
  const maxBumps = params.options.maxBumps ?? DEFAULT_WATCHER_MAX_BUMPS;

  let currentHash = params.initialHash;
  let currentMaxFee = params.maxFeePerGas;
  let currentPriorityFee = params.maxPriorityFeePerGas;
  let bumps = 0;
  let lastBroadcastAt = params.nowMs();
  let stopped = false;

  const stopWithoutReset = () => {
    stopped = true;
  };

  const exitUnmined = () => {
    if (stopped) return;
    stopped = true;
    params.onUnminedExit();
  };

  const scheduleNext = () => {
    if (stopped) return;
    const timer = setTimeout(() => {
      void tick();
    }, pollIntervalMs);
    if (typeof timer.unref === "function") {
      timer.unref();
    }
  };

  const tick = async () => {
    if (stopped) return;
    try {
      // Check if current tx was mined
      try {
        const receipt = await params.publicClient.getTransactionReceipt({
          hash: currentHash,
        });
        if (receipt) {
          stopped = true;
          return;
        }
      } catch {
        // Still pending (TransactionReceiptNotFoundError)
      }

      // Check if this nonce was already mined (e.g. an earlier hash confirmed)
      const latestNonce = await params.publicClient.getTransactionCount({
        address: params.account.address,
        blockTag: "latest",
      });
      if (latestNonce > params.nonce) {
        stopped = true;
        return;
      }

      if (bumps >= maxBumps) {
        // Exhausted all rebroadcast attempts without mining: reset tracked nonce
        // so a dropped mempool tx does not create a permanent nonce gap.
        exitUnmined();
        return;
      }

      if (params.nowMs() - lastBroadcastAt >= bumpAfterMs) {
        const nextMaxFee = bumpFee(currentMaxFee);
        const nextPriorityFee = bumpFee(currentPriorityFee);
        const capCheck = feeWithinSponsorshipCaps(
          {
            maxFeePerGas: nextMaxFee,
            maxPriorityFeePerGas: nextPriorityFee,
          },
          params.chainId,
        );
        if (!capCheck.ok) {
          // Never exceed the configured sponsorship fee ceiling; original tx
          // may still be in the mempool, so stop bumping without resetting nonce.
          stopWithoutReset();
          return;
        }

        const extraWei = params.gas * (nextMaxFee - currentMaxFee);
        let releaseBumpBudget: (() => void) | null = null;
        if (params.options.reserveBumpBudget && extraWei > BigInt(0)) {
          releaseBumpBudget = params.options.reserveBumpBudget(extraWei);
          if (!releaseBumpBudget) {
            // Daily budget exhausted: stop bumping without clobbering tracked nonce.
            stopWithoutReset();
            return;
          }
        }

        const tx: TransactionSerializableEIP1559 = {
          type: "eip1559",
          chainId: params.chainId,
          nonce: params.nonce,
          to: params.to,
          data: params.data,
          gas: params.gas,
          maxFeePerGas: nextMaxFee,
          maxPriorityFeePerGas: nextPriorityFee,
          value: params.value,
        };
        try {
          const signed = await params.account.signTransaction(tx);
          currentHash = await params.publicClient.sendRawTransaction({
            serializedTransaction: signed,
          });
        } catch {
          releaseBumpBudget?.();
          exitUnmined();
          return;
        }
        currentMaxFee = nextMaxFee;
        currentPriorityFee = nextPriorityFee;
        bumps += 1;
        lastBroadcastAt = params.nowMs();
      }
    } catch {
      // Best-effort watcher: stop cleanly on transient RPC failure without leaving a permanent gap.
      exitUnmined();
      return;
    }

    scheduleNext();
  };

  scheduleNext();
}

/**
 * Acquires the process-wide nonce mutex for the relayer account, assigns the
 * next nonce, signs an EIP-1559 transaction with the relayer account,
 * broadcasts it, updates the tracked nonce, and starts a best-effort
 * non-blocking rebroadcast watcher that respects fee ceilings and recovers
 * cleanly if a mempool tx is dropped.
 */
export async function sendRelayedTransaction(
  params: SendRelayedTxParams,
): Promise<{ hash: Hex; nonce: number }> {
  const {
    chainId,
    account,
    publicClient,
    to,
    data = "0x",
    value = BigInt(0),
    gas,
    maxFeePerGas,
    maxPriorityFeePerGas,
    rebroadcast = {},
    nowMs = Date.now,
    nonceStaleResetMs = DEFAULT_NONCE_STALE_RESET_MS,
  } = params;

  const { hash, nonce } = await withRelayerNonceMutex(
    chainId,
    account.address,
    async (state) => {
      const pendingNonce = await publicClient.getTransactionCount({
        address: account.address,
        blockTag: "pending",
      });

      // Recover automatically if a prior tx was dropped from the mempool and
      // pendingNonce stayed below our tracked nextNonce past the staleness window.
      if (
        state.nextNonce !== undefined &&
        pendingNonce < state.nextNonce &&
        state.lastBroadcastAt !== undefined &&
        nowMs() - state.lastBroadcastAt >= nonceStaleResetMs
      ) {
        state.nextNonce = undefined;
        state.lastBroadcastAt = undefined;
      }

      const nonce =
        state.nextNonce !== undefined
          ? Math.max(pendingNonce, state.nextNonce)
          : pendingNonce;

      const tx: TransactionSerializableEIP1559 = {
        type: "eip1559",
        chainId,
        nonce,
        to,
        data,
        gas,
        maxFeePerGas,
        maxPriorityFeePerGas,
        value,
      };

      const serializedTransaction = await account.signTransaction(tx);
      try {
        const txHash = await publicClient.sendRawTransaction({
          serializedTransaction,
        });
        state.nextNonce = nonce + 1;
        state.lastBroadcastAt = nowMs();
        return { hash: txHash, nonce };
      } catch (error) {
        if (isNonceError(error)) {
          state.nextNonce = undefined;
          state.lastBroadcastAt = undefined;
        }
        throw error;
      }
    },
  );

  startRebroadcastWatcher({
    chainId,
    account,
    publicClient,
    to,
    data,
    value,
    gas,
    nonce,
    initialHash: hash,
    maxFeePerGas,
    maxPriorityFeePerGas,
    options: rebroadcast,
    nowMs,
    onUnminedExit: () => {
      void withRelayerNonceMutex(chainId, account.address, async (state) => {
        try {
          const pendingNonce = await publicClient.getTransactionCount({
            address: account.address,
            blockTag: "pending",
          });
          if (pendingNonce <= nonce) {
            state.nextNonce = undefined;
            state.lastBroadcastAt = undefined;
          }
        } catch {
          // Leave nonce state untouched if RPC cannot confirm eviction.
        }
      });
    },
  });

  return { hash, nonce };
}
