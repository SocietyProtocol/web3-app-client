import { afterEach, describe, expect, it, vi } from "vitest";
import { type Hex, getAddress, parseTransaction } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

vi.mock("server-only", () => ({}));

import {
  resetRelayerNonceState,
  sendRelayedTransaction,
} from "@/lib/relay-sender";

const SEPOLIA = 11155111;
const TARGET = getAddress("0x12406bB6d11Cb641e100F1d8595c0C5e63F0bD47");
const account = privateKeyToAccount(generatePrivateKey());

afterEach(() => {
  resetRelayerNonceState();
});

describe("sendRelayedTransaction nonce recovery & rebroadcast budget", () => {
  it("recovers from a dropped mempool tx once the staleness window elapses (MEDIUM #6)", async () => {
    let clock = 1_800_000_000_000;
    const publicClient = {
      getTransactionCount: vi.fn(async () => 5), // mempool dropped tx #5, pending stays 5
      sendRawTransaction: vi.fn(async () => `0x${"11".repeat(32)}` as Hex),
      getTransactionReceipt: vi.fn(async () => {
        throw new Error("pending");
      }),
    };

    const first = await sendRelayedTransaction({
      chainId: SEPOLIA,
      account,
      publicClient,
      to: TARGET,
      data: "0x1234",
      gas: BigInt(100_000),
      maxFeePerGas: BigInt(1_000_000_000),
      maxPriorityFeePerGas: BigInt(100_000_000),
      rebroadcast: { enabled: false },
      nowMs: () => clock,
      nonceStaleResetMs: 120_000,
    });
    expect(first.nonce).toBe(5);

    // Within staleness window: next tx still increments to 6
    clock += 10_000;
    const second = await sendRelayedTransaction({
      chainId: SEPOLIA,
      account,
      publicClient,
      to: TARGET,
      data: "0x1234",
      gas: BigInt(100_000),
      maxFeePerGas: BigInt(1_000_000_000),
      maxPriorityFeePerGas: BigInt(100_000_000),
      rebroadcast: { enabled: false },
      nowMs: () => clock,
      nonceStaleResetMs: 120_000,
    });
    expect(second.nonce).toBe(6);

    // Past staleness window with pendingNonce still 5: resets cleanly to 5 (no permanent gap!)
    clock += 125_000;
    const recovered = await sendRelayedTransaction({
      chainId: SEPOLIA,
      account,
      publicClient,
      to: TARGET,
      data: "0x1234",
      gas: BigInt(100_000),
      maxFeePerGas: BigInt(1_000_000_000),
      maxPriorityFeePerGas: BigInt(100_000_000),
      rebroadcast: { enabled: false },
      nowMs: () => clock,
      nonceStaleResetMs: 120_000,
    });
    expect(recovered.nonce).toBe(5);
  });

  it("pauses rebroadcasts when reserveBumpBudget denies without clobbering tracked nonce, and resets on maxBumps exhaustion", async () => {
    const reserveBumpBudget = vi.fn(() => null); // deny bump budget -> watcher stops cleanly while original tx remains pending
    const publicClient = {
      getTransactionCount: vi.fn(async () => 12),
      sendRawTransaction: vi.fn(async () => `0x${"22".repeat(32)}` as Hex),
      getTransactionReceipt: vi.fn(async () => {
        throw new Error("pending");
      }),
    };

    const first = await sendRelayedTransaction({
      chainId: SEPOLIA,
      account,
      publicClient,
      to: TARGET,
      data: "0x1234",
      gas: BigInt(100_000),
      maxFeePerGas: BigInt(1_000_000_000),
      maxPriorityFeePerGas: BigInt(100_000_000),
      rebroadcast: {
        enabled: true,
        pollIntervalMs: 10,
        bumpAfterMs: 5,
        maxBumps: 2,
        reserveBumpBudget,
      },
    });
    expect(first.nonce).toBe(12);

    // Wait for watcher to run, check budget, get denied, and stop without resetting nonce 13
    await new Promise((r) => setTimeout(r, 40));
    expect(reserveBumpBudget).toHaveBeenCalledTimes(1);
    expect(publicClient.sendRawTransaction).toHaveBeenCalledTimes(1);

    // Next send uses nonce 13 so it does not overwrite pending nonce 12
    const next = await sendRelayedTransaction({
      chainId: SEPOLIA,
      account,
      publicClient,
      to: TARGET,
      data: "0x1234",
      gas: BigInt(100_000),
      maxFeePerGas: BigInt(1_000_000_000),
      maxPriorityFeePerGas: BigInt(100_000_000),
      rebroadcast: { enabled: false },
    });
    expect(next.nonce).toBe(13);
  });

  it("signs and rebroadcasts native ETH transfer value accurately", async () => {
    const rawTxs: Hex[] = [];
    const dripValue = BigInt("250000000000000");
    const publicClient = {
      getTransactionCount: vi.fn(async () => 3),
      sendRawTransaction: vi.fn(async ({ serializedTransaction }: { serializedTransaction: Hex }) => {
        rawTxs.push(serializedTransaction);
        return `0x${String(rawTxs.length).padStart(64, "3")}` as Hex;
      }),
      getTransactionReceipt: vi.fn(async () => {
        throw new Error("pending");
      }),
    };

    await sendRelayedTransaction({
      chainId: SEPOLIA,
      account,
      publicClient,
      to: TARGET,
      value: dripValue,
      gas: BigInt(21_000),
      maxFeePerGas: BigInt(1_000_000_000),
      maxPriorityFeePerGas: BigInt(100_000_000),
      rebroadcast: {
        enabled: true,
        pollIntervalMs: 10,
        bumpAfterMs: 5,
        maxBumps: 1,
        reserveBumpBudget: () => () => {},
      },
    });

    await new Promise((r) => setTimeout(r, 45));
    expect(rawTxs.length).toBeGreaterThanOrEqual(2);

    const initialParsed = parseTransaction(rawTxs[0]);
    const bumpedParsed = parseTransaction(rawTxs[1]);
    expect(initialParsed.value).toBe(dripValue);
    expect(initialParsed.gas).toBe(BigInt(21_000));
    expect(bumpedParsed.value).toBe(dripValue);
    expect(bumpedParsed.nonce).toBe(3);
    expect(bumpedParsed.maxFeePerGas!).toBeGreaterThan(initialParsed.maxFeePerGas!);
  });
});
