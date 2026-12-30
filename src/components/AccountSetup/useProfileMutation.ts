import { SocietyProtocolBadgesABI } from "@/abis/SocietyProtocolBadges";
import { ProfileResponse } from "@/app/api/profile/route";
import { useAuth } from "@/hooks/useAuth";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef } from "react";
import { useAccount } from "wagmi";
import { AccountData } from "@/validation/account";
import { throwResponseError } from "@/utils/errors";
import { Address } from "viem";
import { useTransaction } from "@/hooks/useTransaction";
import { useChainVar } from "@/hooks/useChainVar";
import { contracts } from "@/consts/contracts";
import { useUserQuery } from "@/data/users/useUserQuery";
import { useProfileId } from "@/data/users/useProfileId";
import type { SavedProfile } from "@/data/users/savedProfile";
import { showSavedProfile } from "@/data/users/showSavedProfile";
import { capturePostHogEvent } from "@/lib/posthog";
import { PREVIEW_METADATA_URI } from "@/lib/payment-label";
import { NAME_MATCH_QUERY_KEY_PREFIX } from "@/data/community-members/queryKeys";
import { type RelayInvitePayload } from "@/lib/relay-typed-data";

export interface UseProfileMutationOptions {
  relayInvite?: RelayInvitePayload;
}

export const useProfileMutation = (
  overrideAddress?: Address,
  options?: UseProfileMutationOptions,
) => {
  const relayInvite = options?.relayInvite;
  const contractAddress = useChainVar(contracts.badges);
  const { address } = useAccount();
  const userAddress = overrideAddress || address;
  const { generateAuthPayload } = useAuth();
  const queryClient = useQueryClient();
  const pendingProfileEventRef = useRef<{
    data: AccountData;
    profileExists: boolean;
  } | null>(null);
  // Whose profile was sent: the account can change before it is confirmed.
  const sentProfileRef = useRef<{
    address: Address;
    saved: SavedProfile;
  } | null>(null);

  const user = useUserQuery(userAddress);
  const onChainProfileId = useProfileId(userAddress);

  const username = useMemo(
    () =>
      user.data?.name ||
      (userAddress
        ? `${userAddress.slice(0, 6)}...${userAddress.slice(-4)}`
        : "Unknown User"),
    [user.data?.name, userAddress],
  );

  const uploadIpfsResult = useMutation<ProfileResponse, Error, AccountData>({
    mutationFn: async (data) => {
      // Generate authentication payload
      const body = JSON.stringify(data);
      const authPayload = await generateAuthPayload("/api/profile", body);

      const response = await fetch("/api/profile", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-auth-payload": JSON.stringify(authPayload),
        },
        body,
      });

      if (!response.ok) {
        await throwResponseError(response);
      }

      const responseData: ProfileResponse = await response.json();

      return responseData;
    },
  });

  // The metadata URI only exists after the upload on submit; preview the
  // call with a stand-in so the button can say who pays.
  const profileId = user.data?.profile?.id;
  const preview = useMemo(
    () =>
      user.isLoading
        ? undefined
        : {
            address: contractAddress,
            abi: SocietyProtocolBadgesABI,
            functionName:
              profileId !== undefined ? "updateProfileURI" : "createProfile",
            args:
              profileId !== undefined
                ? [BigInt(profileId), PREVIEW_METADATA_URI]
                : [PREVIEW_METADATA_URI],
          },
    [user.isLoading, contractAddress, profileId],
  );

  const transaction = useTransaction({
    preview,
    relayInvite: profileId === undefined ? relayInvite : undefined,
    // A new member has no profile to show until the user is refetched, so
    // that comes before the success. An existing one would lose the name and
    // picture until the subgraph has them: showSavedProfile refetches it.
    queryKeysToInvalidateOnSuccess: [
      ...(profileId === undefined
        ? [["user", userAddress?.toLowerCase()]]
        : []),
      ["users"],
      // A new or changed display name changes who a member search matches.
      [...NAME_MATCH_QUERY_KEY_PREFIX],
      // The on-chain read decides the setup prompt while the subgraph lags.
      onChainProfileId.queryKey,
    ],
    onSuccess: (transactionReceipt) => {
      const sentProfile = sentProfileRef.current;
      if (sentProfile) {
        sentProfileRef.current = null;
        void showSavedProfile(
          queryClient,
          sentProfile.address,
          sentProfile.saved,
          { justRefetched: profileId === undefined },
        );
      }

      const pendingProfileEvent = pendingProfileEventRef.current;

      if (!pendingProfileEvent) {
        return;
      }

      try {
        if (!userAddress) {
          return;
        }
        capturePostHogEvent("profile_saved", {
          wallet_address: userAddress.toLowerCase(),
          is_create: !pendingProfileEvent.profileExists,
          has_avatar: Boolean(pendingProfileEvent.data.imageUrl),
          has_bio: Boolean(pendingProfileEvent.data.bio?.trim()),
          has_handle: Boolean(pendingProfileEvent.data.name?.trim()),
          tx_hash: transactionReceipt.transactionHash,
        });
      } finally {
        pendingProfileEventRef.current = null;
      }
    },
  });

  const mutate = useCallback(
    async (data: AccountData) => {
      if (user.isLoading) {
        throw new Error("Profile data is still loading. Please try again.");
      }

      const profileExists = user.data?.profile?.id !== undefined;
      pendingProfileEventRef.current = {
        data,
        profileExists,
      };

      const ipfsData = await uploadIpfsResult.mutateAsync({
        ...data,
      });

      if (userAddress) {
        sentProfileRef.current = {
          address: userAddress,
          saved: {
            name: data.name,
            bio: data.bio,
            imageUrl: ipfsData.imageUrl,
          },
        };
      }

      const trimmedName = data.name?.trim();
      await transaction.execute({
        address: contractAddress,
        abi: SocietyProtocolBadgesABI,
        functionName: profileExists ? "updateProfileURI" : "createProfile",
        args:
          user.data?.profile?.id !== undefined
            ? [BigInt(user.data?.profile?.id), ipfsData.uri]
            : [ipfsData.uri],
        relayInvite: profileExists ? undefined : relayInvite,
        previewLabel: profileExists
          ? "Update profile"
          : trimmedName
            ? `Create profile '${trimmedName}'`
            : "Create profile",
      });
    },
    [
      user,
      userAddress,
      uploadIpfsResult,
      transaction,
      contractAddress,
      relayInvite,
    ],
  );

  const reset = useCallback(() => {
    uploadIpfsResult.reset();
    transaction.reset();
  }, [uploadIpfsResult, transaction]);

  const error =
    uploadIpfsResult.error ||
    (transaction.isError ? new Error("Transaction failed") : null);

  return {
    username,
    user,
    transaction,
    isUploadingToIpfs: uploadIpfsResult.isPending,
    error,
    mutate,
    reset,
  };
};
