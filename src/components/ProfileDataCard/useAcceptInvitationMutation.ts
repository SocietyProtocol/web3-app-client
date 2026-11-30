import { SocietyProtocolBadgesABI } from "@/abis/SocietyProtocolBadges";
import { contracts } from "@/consts/contracts";
import { useChainVar } from "@/hooks/useChainVar";
import { useTransaction } from "@/hooks/useTransaction";
import { Address, Hex, TransactionReceipt } from "viem";
import { capturePostHogEvent } from "@/lib/posthog";
import { useOutpostAccount } from "@/hooks/useOutpostAccount";
import { NAME_MATCH_QUERY_KEY_PREFIX } from "@/data/community-members/queryKeys";

interface AcceptInvitationData {
  inviter: Address;
  nonce: bigint;
  expiry: bigint;
  signature: Hex;
}

interface UseAcceptInvitationMutationParams {
  onSuccess?: (receipt: TransactionReceipt) => void;
  onError?: (error: unknown) => void;
  args?: AcceptInvitationData;
}

export const useAcceptInvitationMutation = ({
  onSuccess,
  onError,
  args,
}: UseAcceptInvitationMutationParams) => {
  const { address } = useOutpostAccount();
  return useTransaction({
    address: useChainVar(contracts.badges),
    abi: SocietyProtocolBadgesABI,
    functionName: "acceptInvite",
    args: args
      ? [args.inviter, args.nonce, args.expiry, args.signature]
      : undefined,
    successMessage: "Invitation accepted successfully",
    errorMessage: "Failed to accept invitation",
    queryKeysToInvalidateOnSuccess: [
      ["user", address?.toLowerCase()],
      // A new member must match a search by name right away.
      [...NAME_MATCH_QUERY_KEY_PREFIX],
    ],
    onSuccess: (receipt) => {
      capturePostHogEvent("invitation_accepted", {
        wallet_address: address?.toLowerCase(),
        tx_hash: receipt.transactionHash,
        inviter: args?.inviter,
      });
      onSuccess?.(receipt);
    },
    onError,
  });
};
