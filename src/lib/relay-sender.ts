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
const DEFAULT_WATCHER_POLL_MS = 15_000;
const DEFAULT_WATCHER_BUMP_AFTER_MS = 30_000;
const DEFAULT_WATCHER_MAX_BUMPS = 3;
const FEE_BUMP_NUMERATOR = BigInt(115);
const FEE_BUMP_DENOMINATOR = BigInt(100);

type NonceState = {
  tail: Promise<void>;
  nextNonce: number | undefined;
};

const nonceStates = new Map<string, NonceState>();

function stateKey(chainId: number, address: Address): string {
  return `${chainId}:${address.toLowerCase()}`;
}

function getNonceState(chainId: number, address: Address): NonceState {
  const key = stateKey(chainId, address);
  let state = nonceStates.get(key);
  if (!state) {
    state = { tail: Promise.resolve(), nextNonce: undefined };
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
  fn: (state: { nextNonce: number | undefined }) => Promise<T>,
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
};

export type SendRelayedTxParams = {
  chainId: number;
  account: LocalAccount;
  publicClient: Pick<
    PublicClient,
    "getTransactionCount" | "sendRawTransaction" | "getTransactionReceipt"
  >;
  to: Address;
  data: Hex;
  gas: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  rebroadcast?: RebroadcastOptions;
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

function startRebroadcastWatcher(params: {
  chainId: number;
  account: LocalAccount;
  publicClient: Pick<
    PublicClient,
    "getTransactionCount" | "sendRawTransaction" | "getTransactionReceipt"
  >;
  to: Address;
  data: Hex;
  gas: bigint;
  nonce: number;
  initialHash: Hex;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  options: RebroadcastOptions;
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
  let lastBroadcastAt = Date.now();
  let stopped = false;

  const scheduleNext = () => {
    if (stopped || bumps >= maxBumps) return;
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

      if (Date.now() - lastBroadcastAt >= bumpAfterMs) {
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
          // Never exceed the configured sponsorship fee ceiling.
          stopped = true;
          return;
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
          value: BigInt(0),
        };
        const signed = await params.account.signTransaction(tx);
        currentHash = await params.publicClient.sendRawTransaction({
          serializedTransaction: signed,
        });
        currentMaxFee = nextMaxFee;
        currentPriorityFee = nextPriorityFee;
        bumps += 1;
        lastBroadcastAt = Date.now();
      }
    } catch {
      // Best-effort watcher: swallow transient RPC/signing errors and stop on nonce conflict
      stopped = true;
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
 * non-blocking rebroadcast watcher that respects fee ceilings.
 */
export async function sendRelayedTransaction(
  params: SendRelayedTxParams,
): Promise<{ hash: Hex; nonce: number }> {
  const {
    chainId,
    account,
    publicClient,
    to,
    data,
    gas,
    maxFeePerGas,
    maxPriorityFeePerGas,
    rebroadcast = {},
  } = params;

  const { hash, nonce } = await withRelayerNonceMutex(
    chainId,
    account.address,
    async (state) => {
      const pendingNonce = await publicClient.getTransactionCount({
        address: account.address,
        blockTag: "pending",
      });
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
        value: BigInt(0),
      };

      const serializedTransaction = await account.signTransaction(tx);
      try {
        const txHash = await publicClient.sendRawTransaction({
          serializedTransaction,
        });
        state.nextNonce = nonce + 1;
        return { hash: txHash, nonce };
      } catch (error) {
        if (isNonceError(error)) {
          state.nextNonce = undefined;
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
    gas,
    nonce,
    initialHash: hash,
    maxFeePerGas,
    maxPriorityFeePerGas,
    options: rebroadcast,
  });

  return { hash, nonce };
}
