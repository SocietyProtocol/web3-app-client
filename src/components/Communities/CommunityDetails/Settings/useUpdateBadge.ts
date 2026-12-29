import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { TransactionReceipt } from "viem";
import { useAccount } from "wagmi";
import { CommunityRegistryAbi } from "@/abis/CommunityRegistry";
import { contracts } from "@/consts/contracts";
import { decodeBadgeModified } from "@/data/badges/decodeUtils";
import { refetchSavedBadge } from "@/data/badges/refetchSavedBadge";
import { useChainVar } from "@/hooks/useChainVar";
import { useMutateMetadata } from "@/hooks/useMutateMetadata";
import { useTransaction } from "@/hooks/useTransaction";
import { capturePostHogEvent } from "@/lib/posthog";
import { BADGE_ROLE_LABELS, CommunityBadgeRole } from "./badgeTypes";

interface UseUpdateBadgeProps {
  enabled?: boolean;
  communityId: string;
  badgeId?: string;
  badgeName?: string;
  /** Used for labeling in PostHog events, e.g. "manager", "assistant", "member" */
  badgeRole: CommunityBadgeRole;
  onSuccess?: (receipt: TransactionReceipt) => void;
  onError?: (error: unknown) => void;
}

export function useUpdateBadge({
  enabled = true,
  communityId,
  badgeId,
  badgeName,
  badgeRole,
  onSuccess,
  onError,
}: UseUpdateBadgeProps) {
  const registryAddress = useChainVar(contracts.communityRegistry);
  const { address } = useAccount();
  const queryClient = useQueryClient();

  const uploadMetadata = useMutateMetadata({ onError });

  const hasArgs = !!communityId && !!badgeId && !!badgeName;

  // What shows the badge's picture besides the badge itself.
  const relatedQueryKeys = [
    ["community", communityId],
    ["communities"],
    ["badges"],
    ["user", address?.toLowerCase()],
  ];

  const transaction = useTransaction({
    address: registryAddress,
    abi: CommunityRegistryAbi,
    functionName: "modifyBadge",
    args:
      enabled && hasArgs
        ? [BigInt(communityId), BigInt(badgeId), badgeName, ""]
        : undefined,
    enabled: enabled && hasArgs,
    simulate: enabled && hasArgs,
    waitForSync: true,
    successMessage: `${BADGE_ROLE_LABELS[badgeRole]} updated successfully`,
    queryKeysToInvalidateOnSuccess: [["badge", badgeId], ...relatedQueryKeys],
    onSuccess: (receipt) => {
      const modified = decodeBadgeModified(receipt);
      if (modified?.metadataURI) {
        void refetchSavedBadge(
          queryClient,
          modified.id.toString(),
          modified.metadataURI,
          relatedQueryKeys,
        );
      }
      capturePostHogEvent(`community_${badgeRole}_badge_updated`, {
        community_id: communityId,
        badge_id: badgeId,
        wallet_address: address?.toLowerCase(),
        tx_hash: receipt.transactionHash,
      });
      onSuccess?.(receipt);
    },
    onError,
  });

  const update = useCallback(
    async (
      badgeId: string,
      name: string,
      imageUrl: string | null,
      metadata: string,
    ) => {
      let uri = "";
      const hasMetadata = !!imageUrl || !!metadata;

      if (hasMetadata) {
        const metadataObj = {
          ...(metadata
            ? (JSON.parse(metadata) as Record<string, unknown>)
            : {}),
          imageUrl,
        };

        const res = await uploadMetadata.mutateAsync(metadataObj);
        uri = res.uris[0];
      }

      await transaction.execute({
        address: registryAddress,
        abi: CommunityRegistryAbi,
        functionName: "modifyBadge",
        args: [BigInt(communityId), BigInt(badgeId), name, uri],
      });
    },
    [communityId, registryAddress, transaction, uploadMetadata],
  );

  const reset = useCallback(() => {
    uploadMetadata.reset();
    transaction.reset();
  }, [transaction, uploadMetadata]);

  return {
    update,
    reset,
    isLoading: uploadMetadata.isPending || transaction.isLoading,
    isUploadingToIpfs: uploadMetadata.isPending,
    isWritingContract: transaction.isLoading,
    status: transaction.status,
    error: uploadMetadata.error ?? transaction.txReceipt.error,
    routeKind: transaction.routeKind,
    gas: transaction.gas,
    gasLoading: transaction.gasLoading,
    gasError: transaction.gasError,
  };
}
