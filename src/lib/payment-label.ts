import { Abi, Address, encodeFunctionData } from "viem";
import { isSponsoredCall } from "@/lib/sponsorship-policy";

export type WriteRouteKind = "sponsored" | "owner";

export const FREE_LABEL = "Free - Society covers gas";
export const PAID_LABEL = "Paid by your wallet";

/**
 * Stands in for a metadata URI that is only uploaded on submit, so the
 * route and fee can be shown before the click. Same shape as the URIs
 * /api/profile returns, so a profile preview is sponsored like the real one.
 * Never sent.
 */
export const PREVIEW_METADATA_URI =
  "ipfs://bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy";

/** Who pays for a write and its fee, as useTransaction reports them. */
export type WritePayment = {
  routeKind?: WriteRouteKind;
  gas?: bigint;
  gasLoading?: boolean;
  gasError?: boolean;
};

export const CONFIRM_PROMPT = "Please confirm the transaction in your wallet";
export const SIGN_PROMPT =
  "Please sign to receive free gas from Society. It's free.";

/**
 * What the line next to a write button says about who pays.
 * - loading: the route or the fee is still being worked out.
 * - free: Society sponsors the write; the user only signs.
 * - paid: the connected wallet pays; feeUsd is the estimate when known.
 * null shows nothing: the route is unknown.
 */
export type PaymentLabel =
  | { kind: "loading" }
  | { kind: "free" }
  | { kind: "paid"; feeUsd?: bigint };

export function paymentLabel(input: WritePayment): PaymentLabel | null {
  if (input.gasLoading) return { kind: "loading" };
  switch (input.routeKind) {
    case "sponsored":
      return { kind: "free" };
    case "owner":
      return {
        kind: "paid",
        feeUsd: input.gasError ? undefined : input.gas,
      };
    default:
      return null;
  }
}

/**
 * Who pays once Society has refused to sponsor a write and the wallet was
 * asked to pay instead: the wallet, although the call alone says "sponsored".
 * Other routes are unchanged.
 */
export function routeKindAfterRefusal(
  routeKind: WriteRouteKind | undefined,
  sponsorshipRefused: boolean,
): WriteRouteKind | undefined {
  return sponsorshipRefused && routeKind === "sponsored" ? "owner" : routeKind;
}

/** The wallet prompt while a write waits for the user. */
export function walletPrompt(routeKind?: WriteRouteKind): string {
  return routeKind === "sponsored" ? SIGN_PROMPT : CONFIRM_PROMPT;
}

/**
 * The wallet prompt for a call about to be sent, chosen from the sponsorship
 * allowlist without touching the chain: a signature for writes known to be
 * sponsored, a transaction otherwise.
 */
export function pendingWalletPrompt({
  chainId,
  to,
  abi,
  functionName,
  args,
  value,
}: {
  chainId: number;
  to: Address;
  abi: readonly unknown[];
  functionName: string;
  args?: readonly unknown[];
  value?: bigint;
}): string {
  let routeKind: WriteRouteKind | undefined;
  try {
    const data = encodeFunctionData({
      abi: abi as Abi,
      functionName,
      args: args ?? [],
    });
    routeKind = isSponsoredCall({ chainId, to, data, value })
      ? "sponsored"
      : "owner";
  } catch {
    routeKind = undefined;
  }
  return walletPrompt(routeKind);
}

export const SIGN_WAIT_TEXT = "Waiting for your signature...";

/** Button text while the wallet prompt is open. */
export function walletWaitText(
  routeKind: WriteRouteKind | undefined,
  paidText: string,
): string {
  return routeKind === "sponsored" ? SIGN_WAIT_TEXT : paidText;
}
