import { expect } from "@playwright/test";
import {
  encodeFunctionData,
  erc20Abi,
  formatEther,
  formatUnits,
  isAddressEqual,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { ChainLinkFeedABI } from "../../src/abis/ChainlinkFeed";
import { contracts } from "../../src/consts/contracts";
import type { Chain } from "./chain/chain";
import type { Persona } from "./personas";
import type { TestWallet } from "./wallet/test-wallet";

/**
 * Checks of who sent and who paid for a write the page just made, from the
 * wallet's request log and the chain. Clear the log (wallet.clearRequests())
 * before the action, so that it holds only what the action asked for.
 */

type Asked = { from?: Address; to?: Address; data?: Hex; value?: Hex };

/** The transaction of a request in the wallet's log, as the app handed it over. */
export function asked(request: { params?: unknown }): Asked {
  return (request.params as [Asked])[0];
}

/**
 * The write went directly from the connected wallet (`persona.address`) to
 * the contract `to`. Checks that
 *   - the wallet was asked for exactly one transaction, approved, for
 *     exactly `signatures` signatures (0 by default; 1 when the action first
 *     signs an upload authentication), and for no EIP-5792 batch;
 *   - it went from `persona.address` straight to `to`, with no ETH (unless
 *     `value` is given), and matching `data` when provided;
 *   - the wallet paid exactly its fee.
 * Returns the receipt.
 */
export async function expectOwnerSentDirectly(
  { wallet, chain }: { wallet: TestWallet; chain: Chain },
  input: {
    persona: Persona;
    to: Address;
    balanceBefore: bigint;
    signatures?: number;
    data?: Hex;
    value?: bigint;
  },
): Promise<TransactionReceipt> {
  const { persona } = input;

  const sends = wallet.sendTransactionRequests();
  expect(
    sends.map((request) => request.outcome),
    "one transaction, approved",
  ).toEqual(["ok"]);
  expect(
    wallet.signatureRequests().map((request) => `${request.method}:${request.outcome}`),
    "signatures the wallet was asked for",
  ).toEqual(Array.from({ length: input.signatures ?? 0 }, () => "personal_sign:ok"));
  expect(wallet.sendCallsRequests(), "no wallet_sendCalls").toHaveLength(0);

  const transaction = asked(sends[0]);
  expect(isAddressEqual(transaction.from!, persona.address), `sent from ${transaction.from}`).toBe(true);
  expect(isAddressEqual(transaction.to!, input.to), `sent to ${transaction.to}`).toBe(true);
  expect(BigInt(transaction.value ?? "0x0"), "value carried").toBe(input.value ?? BigInt(0));
  if (input.data !== undefined) {
    expect(transaction.data?.toLowerCase(), "call data").toBe(input.data.toLowerCase());
  }

  const receipt = await chain.receipt(sends[0].hash!);
  expect(isAddressEqual(receipt.from, persona.address)).toBe(true);
  expect(isAddressEqual(receipt.to!, input.to)).toBe(true);

  const balanceAfter = await chain.balance(persona.address);
  expect(input.balanceBefore - balanceAfter, "the wallet paid the fee").toBe(
    receipt.gasUsed * receipt.effectiveGasPrice + (input.value ?? BigInt(0)),
  );
  return receipt;
}

// ---- what the wallet is told it will pay -----------------------------------

/** The transaction the wallet was last asked to send, as the app handed it over. */
export function lastTransactionAsked(wallet: TestWallet): { from: Address; to: Address; data: Hex; gas?: Hex } {
  const requests = wallet.sendTransactionRequests();
  const [transaction] = requests[requests.length - 1].params as [{ from: Address; to: Address; data: Hex; gas?: Hex }];
  return transaction;
}

/**
 * What a transaction is expected to cost right now: its gas estimate times
 * the current gas price. This is how the app prices a write the wallet
 * pays for, so while the wallet prompt is held (nothing is mined in
 * between) it is the very amount the app showed.
 */
export async function expectedCost(chain: Chain, transaction: { from: Address; to: Address; data: Hex }) {
  const [gas, gasPrice] = await Promise.all([
    chain.public.estimateGas({ account: transaction.from, to: transaction.to, data: transaction.data }),
    chain.public.getGasPrice(),
  ]);
  return gas * gasPrice;
}

/**
 * A fee in wei as the gas label's tooltip states it: in USD at the chain's
 * ETH price feed, eight decimals ("$0.00123456").
 */
export async function feeInUsd(chain: Chain, wei: bigint): Promise<string> {
  const price = await chain.public.readContract({
    address: contracts.chainlinkFeed.sepolia,
    abi: ChainLinkFeedABI,
    functionName: "latestAnswer",
  });
  return `$${formatUnits((wei * price) / BigInt(10) ** BigInt(18), 8)}`;
}

/** An amount of wei the way the app's messages show it: in ETH, rounded up to five decimals. */
export function shownEth(wei: bigint): string {
  const step = BigInt(10) ** BigInt(13);
  return formatEther(((wei + step - BigInt(1)) / step) * step);
}

/** The ETH amount a message names ("about 0.00012 ETH"), in wei. */
export function amountNamed(message: string): bigint {
  const match = /about ([\d.]+) ETH/.exec(message);
  if (!match) throw new Error(`No "about <n> ETH" in: ${message}`);
  const [whole, fraction = ""] = match[1].split(".");
  return BigInt(whole) * BigInt(10) ** BigInt(18) + BigInt(fraction.padEnd(18, "0"));
}

/**
 * The write took two transactions of the wallet itself: first
 * approve(spender, amount) on `token`, then the call `data` on `to`.
 * Checks that
 *   - the wallet was asked for exactly two transactions, both approved, and
 *     for no signature and no EIP-5792 batch;
 *   - both went from the wallet straight to their contract, with
 *     exactly the expected call data and no ETH;
 *   - the wallet paid exactly the two fees.
 * Clear the wallet's log before the action. Returns both receipts.
 */
export async function expectOwnerApprovedThenSent(
  { wallet, chain }: { wallet: TestWallet; chain: Chain },
  input: {
    persona: Persona;
    token: Address;
    spender: Address;
    amount: bigint;
    to: Address;
    data: Hex;
    balanceBefore: bigint;
  },
): Promise<{ approval: TransactionReceipt; action: TransactionReceipt }> {
  const { persona } = input;
  const sends = wallet.sendTransactionRequests();
  expect(
    sends.map((request) => request.outcome),
    "two transactions, approved",
  ).toEqual(["ok", "ok"]);
  expect(wallet.signatureRequests(), "no signature request").toHaveLength(0);
  expect(wallet.sendCallsRequests(), "no wallet_sendCalls").toHaveLength(0);

  const expected = [
    {
      to: input.token,
      data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [input.spender, input.amount] }),
      what: "the approval",
    },
    { to: input.to, data: input.data, what: "the action" },
  ];
  const receipts: TransactionReceipt[] = [];
  let fees = BigInt(0);
  for (let index = 0; index < expected.length; index += 1) {
    const { to, data, what } = expected[index];
    const transaction = asked(sends[index]);
    expect(isAddressEqual(transaction.from!, persona.address), `${what} sent from ${transaction.from}`).toBe(true);
    expect(isAddressEqual(transaction.to!, to), `${what} sent to ${transaction.to}`).toBe(true);
    expect(transaction.data?.toLowerCase(), `call data of ${what}`).toBe(data.toLowerCase());
    expect(BigInt(transaction.value ?? "0x0"), `${what} carries no ETH`).toBe(BigInt(0));
    const receipt = await chain.receipt(sends[index].hash!);
    expect(isAddressEqual(receipt.from, persona.address)).toBe(true);
    expect(isAddressEqual(receipt.to!, to)).toBe(true);
    fees += receipt.gasUsed * receipt.effectiveGasPrice;
    receipts.push(receipt);
  }

  expect(input.balanceBefore - (await chain.balance(persona.address)), "the wallet paid the fees").toBe(fees);
  return { approval: receipts[0], action: receipts[1] };
}
