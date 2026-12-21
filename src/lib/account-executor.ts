import { Abi, Address, encodeFunctionData, Hex } from "viem";
import {
  getBalance,
  getCallsStatus,
  getCapabilities,
  sendCalls,
  waitForTransactionReceipt,
} from "wagmi/actions";
import { pollMs } from "@/lib/e2e-timing";
import { wagmiConfig } from "@/lib/wagmi";
import {
  hasSendCallsCapability,
  waitForCallTransactionHash,
} from "./account-capabilities";

export async function walletSupportsSendCalls(chainId: number) {
  try {
    const capabilities = await getCapabilities(wagmiConfig, {
      chainId: chainId as 1 | 11155111,
    });
    return hasSendCallsCapability(capabilities, chainId);
  } catch {
    return false;
  }
}

export async function sendContractCall(parameters: {
  chainId: number;
  address: Hex;
  abi: readonly unknown[];
  functionName: string;
  args?: readonly unknown[];
  value?: bigint;
}): Promise<Hex> {
  const data = encodeFunctionData({
    abi: parameters.abi as Abi,
    functionName: parameters.functionName,
    args: parameters.args,
  });

  const { id } = await sendCalls(wagmiConfig, {
    chainId: parameters.chainId as 1 | 11155111,
    calls: [
      {
        to: parameters.address,
        data,
        value: parameters.value,
      },
    ],
  });

  return waitForCallTransactionHash(() =>
    getCallsStatus(wagmiConfig, { id }),
  );
}

const DRIP_CONFIRM_TIMEOUT_MS = 120_000;

/**
 * Waits for a gas-drip ETH transfer from `/api/relay` to be mined on-chain
 * before prompting the user's wallet for the V1 contract call so the wallet
 * immediately observes the funded ETH balance.
 *
 * Uses a bounded timeout and falls back to checking the recipient's live ETH
 * balance so a relayer fee-bump replacement tx (new hash) never hangs the UI.
 */
export async function waitForGasDripConfirmation(
  hash: Hex,
  chainId: number,
  options?: { recipient?: Address; expectedMinBalanceWei?: bigint },
): Promise<void> {
  const interval = pollMs(2000);
  const recipient = options?.recipient;
  const expectedMin = options?.expectedMinBalanceWei;

  const receiptPromise = waitForTransactionReceipt(wagmiConfig, {
    hash,
    chainId: chainId as 1 | 11155111,
    confirmations: 1,
    pollingInterval: interval,
    timeout: DRIP_CONFIRM_TIMEOUT_MS,
  }).then((receipt) => {
    if (receipt.status !== "success") {
      throw new Error(
        "Sponsored gas transfer failed on-chain. Please try again.",
      );
    }
    return "receipt" as const;
  });

  if (!recipient || !expectedMin || expectedMin <= BigInt(0)) {
    await receiptPromise;
    return;
  }

  let settled = false;
  const balancePromise = new Promise<"balance">((resolve, reject) => {
    const deadline = Date.now() + DRIP_CONFIRM_TIMEOUT_MS;
    const poll = async () => {
      if (settled) return;
      try {
        const bal = await getBalance(wagmiConfig, {
          address: recipient,
          chainId: chainId as 1 | 11155111,
        });
        if (bal.value >= expectedMin) {
          resolve("balance");
          return;
        }
      } catch {
        // Ignore transient RPC poll errors while receipt watcher continues.
      }
      if (Date.now() >= deadline) {
        reject(
          new Error(
            "Timed out waiting for sponsored gas to arrive. Please try again.",
          ),
        );
        return;
      }
      setTimeout(() => void poll(), interval);
    };
    setTimeout(() => void poll(), interval);
  });

  try {
    await Promise.race([receiptPromise, balancePromise]);
  } finally {
    settled = true;
  }
}
