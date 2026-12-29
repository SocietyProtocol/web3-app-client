import {
  createContext,
  useCallback,
  useContext,
  ReactNode,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useForm, UseFormReturn } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useAccount, useChainId, usePublicClient } from "wagmi";
import { useProfileMutation } from "./useProfileMutation";
import { ValidationError } from "@/errors/ValidationError";
import { AccountData, accountValidationSchema } from "@/validation/account";
import { useUserQuery } from "@/data/users/useUserQuery";
import { useChainVar } from "@/hooks/useChainVar";
import { contracts } from "@/consts/contracts";
import { type RelayInvitePayload } from "@/lib/relay-typed-data";
import {
  type ParsedReferralCode,
  parseSetupReferralCode,
  verifySetupReferralBinding,
} from "./referralSetup";

interface AccountSetupContextType {
  form: UseFormReturn<AccountData>;
  username?: string;
  user: ReturnType<typeof useUserQuery>;
  transaction: ReturnType<typeof useProfileMutation>["transaction"];
  isUploadingToIpfs: boolean;
  onSubmit: () => void;
  serverError: Error | null;
  reset: () => void;
  getServerFieldError: (field: keyof AccountData) => string | undefined;
  referralCode: string;
  setReferralCode: (value: string) => void;
  resetReferralCode: () => void;
  referralError?: string;
  isValidatingReferral: boolean;
  parsedReferral?: ParsedReferralCode;
  relayInvite?: RelayInvitePayload;
}

const AccountSetupContext = createContext<AccountSetupContextType | undefined>(
  undefined,
);

export const useAccountSetup = () => {
  const context = useContext(AccountSetupContext);
  if (!context) {
    throw new Error("useAccountSetup must be used within AccountSetupProvider");
  }
  return context;
};

interface AccountSetupProviderProps {
  children: ReactNode;
}

export const AccountSetupProvider = ({
  children,
}: AccountSetupProviderProps) => {
  const { address } = useAccount();
  const chainId = useChainId();
  const publicClient = usePublicClient();
  const badgesContractAddress = useChainVar(contracts.badges);

  const [referralCode, setReferralCodeState] = useState("");
  const [bindingState, setBindingState] = useState<{
    key: string;
    valid: boolean;
    error?: string;
  } | null>(null);

  const parsedSync = useMemo(
    () => parseSetupReferralCode(referralCode, address),
    [referralCode, address],
  );

  const bindingKey =
    parsedSync.status === "valid" && address
      ? `${chainId}:${badgesContractAddress.toLowerCase()}:${address.toLowerCase()}:${referralCode.trim()}`
      : "";

  useEffect(() => {
    if (parsedSync.status !== "valid" || !address || !bindingKey) return;
    if (bindingState?.key === bindingKey) return;

    let cancelled = false;
    void verifySetupReferralBinding({
      parsed: parsedSync.parsed,
      invitee: address,
      chainId,
      verifyingContract: badgesContractAddress,
      verifyTypedData: publicClient
        ? (args) => publicClient.verifyTypedData(args)
        : undefined,
    }).then((result) => {
      if (cancelled) return;
      if (result.valid) {
        setBindingState({ key: bindingKey, valid: true });
      } else {
        setBindingState({
          key: bindingKey,
          valid: false,
          error: result.error,
        });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [
    parsedSync,
    address,
    chainId,
    badgesContractAddress,
    publicClient,
    bindingKey,
    bindingState?.key,
  ]);

  const isValidatingReferral = Boolean(
    bindingKey && bindingState?.key !== bindingKey,
  );

  const referralError =
    parsedSync.status === "invalid"
      ? parsedSync.error
      : bindingKey &&
          bindingState?.key === bindingKey &&
          !bindingState.valid
        ? bindingState.error
        : undefined;

  const isReferralBound = Boolean(
    parsedSync.status === "valid" &&
      bindingKey &&
      bindingState?.key === bindingKey &&
      bindingState.valid,
  );

  const parsedReferral = isReferralBound
    ? parsedSync.status === "valid"
      ? parsedSync.parsed
      : undefined
    : undefined;

  const relayInvite = isReferralBound
    ? parsedSync.status === "valid"
      ? parsedSync.relayInvite
      : undefined
    : undefined;

  const {
    username,
    user,
    transaction,
    mutate,
    isUploadingToIpfs,
    error: serverError,
    reset,
  } = useProfileMutation(undefined, { relayInvite });

  const setReferralCode = useCallback(
    (value: string) => {
      setReferralCodeState(value);
      reset();
    },
    [reset],
  );

  const resetReferralCode = useCallback(() => {
    setReferralCodeState("");
    setBindingState(null);
  }, []);

  const form = useForm<AccountData>({
    resolver: zodResolver(accountValidationSchema),
    defaultValues: {
      name: "",
      bio: "",
      imageUrl: null,
    },
    mode: "onChange",
  });

  const onSubmit = form.handleSubmit(mutate);

  // Get server-side validation error for a field
  const getServerFieldError = (
    field: keyof AccountData,
  ): string | undefined => {
    if (serverError instanceof ValidationError) {
      return serverError.details?.[field]?.[0];
    }
    return undefined;
  };

  // Prefill from the existing profile when editing. Only a change of these
  // values resets the form: the user is asked for again for a while after a
  // save, and that must not undo what the member types meanwhile.
  const hasProfile = user.isFetched && user.data?.profile?.id !== undefined;
  const { name, bio, imageUrl } = user.data ?? {};
  useEffect(() => {
    if (!hasProfile) return;

    form.reset({
      name: name || "",
      bio: bio || "",
      imageUrl: imageUrl || null,
    });
  }, [hasProfile, name, bio, imageUrl, form]);

  return (
    <AccountSetupContext.Provider
      value={{
        form,
        username,
        user,
        transaction,
        onSubmit,
        isUploadingToIpfs,
        serverError,
        reset,
        getServerFieldError,
        referralCode,
        setReferralCode,
        resetReferralCode,
        referralError,
        isValidatingReferral,
        parsedReferral,
        relayInvite,
      }}
    >
      {children}
    </AccountSetupContext.Provider>
  );
};
