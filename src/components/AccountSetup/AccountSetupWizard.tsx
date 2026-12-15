import { useState, useEffect, useRef, useCallback } from "react";
import { useSnackbar } from "notistack";
import { Wizard, WizardStep } from "../Wizard";
import { AccountInfoStep } from "./AccountInfoStep";
import { ReviewStep } from "./ReviewStep";
import { AccountSetupProvider, useAccountSetup } from "./AccountSetupContext";
import { useAcceptInvitationMutation } from "../ProfileDataCard/useAcceptInvitationMutation";
import { TransactionButton } from "../Transaction/TransactionButton";
import { useAccount } from "wagmi";
import { Box, Button, Paper, Stack, Typography } from "@mui/material";
import { useCheckWrongNetwork } from "@/hooks/useCheckWrongNetwork";
import { ValidationError } from "@/errors/ValidationError";
import { parseErrorMessage } from "@/utils/errors";
import { walletWaitText } from "@/lib/payment-label";
import { truncateAddress } from "@/utils/string";

const steps: WizardStep[] = [
  { label: "Account Info", description: "Set up your profile" },
  { label: "Review", description: "Review your information" },
];

const AccountSetupWizardContent = ({
  onComplete,
  onStayMounted,
}: {
  onComplete?: () => void;
  onStayMounted?: () => void;
}) => {
  const [activeStep, setActiveStep] = useState(0);
  const { enqueueSnackbar } = useSnackbar();
  const hasCompletedRef = useRef(false);
  const inviteAutoTriggeredRef = useRef(false);
  const {
    transaction,
    form,
    onSubmit,
    isUploadingToIpfs,
    reset,
    referralError,
    isValidatingReferral,
    parsedReferral,
    resetReferralCode,
  } = useAccountSetup();

  const { isSigning, isConfirming, isLoading, isSyncing, isSuccess } =
    transaction;

  const { address } = useAccount();

  const { isWrongNetwork, expectedNetwork } = useCheckWrongNetwork();

  const finishOnboarding = useCallback(() => {
    if (hasCompletedRef.current) return;
    hasCompletedRef.current = true;
    form.reset();
    resetReferralCode();
    reset();
    onComplete?.();
  }, [form, resetReferralCode, reset, onComplete]);

  const awaitingInviteAccept = Boolean(isSuccess && parsedReferral);

  // Only enable/price acceptInvite once the profile has been created so Step 0/1
  // never fires premature simulation or /api/relay?dryRun=1 requests.
  const acceptInvitation = useAcceptInvitationMutation({
    args: awaitingInviteAccept ? parsedReferral : undefined,
    enabled: awaitingInviteAccept,
    onSuccess: finishOnboarding,
  });

  // Watch for profile transaction confirmation: if a referral code was attached,
  // follow up with accepting the invitation; otherwise complete immediately.
  useEffect(() => {
    if (!isSuccess || hasCompletedRef.current) return;

    if (!parsedReferral) {
      finishOnboarding();
      return;
    }

    if (!inviteAutoTriggeredRef.current) {
      inviteAutoTriggeredRef.current = true;
      void acceptInvitation.execute();
    }
  }, [isSuccess, parsedReferral, finishOnboarding, acceptInvitation]);

  const handleNext = async () => {
    // Validate account info step before moving forward
    if (activeStep === 0) {
      const isValid = await form.trigger();

      if (!isValid || referralError || isValidatingReferral) {
        enqueueSnackbar(
          referralError || "Please fix the validation errors before proceeding.",
          {
            variant: "error",
          },
        );
        return;
      }
    }

    setActiveStep((prev) => Math.min(prev + 1, steps.length - 1));
  };

  const handleBack = () => {
    setActiveStep((prev) => Math.max(prev - 1, 0));
  };

  const handleFinish = async () => {
    if (!address) {
      enqueueSnackbar("No wallet connected", { variant: "error" });
      return;
    }

    if (isWrongNetwork) {
      enqueueSnackbar(`Please switch to ${expectedNetwork.name} network.`, {
        variant: "error",
      });
      return;
    }

    try {
      if (parsedReferral) {
        onStayMounted?.();
      }
      // The submit function already handles calling mutateProfile with the form data
      await onSubmit();

      // Success message will be shown after transaction confirmation
      // by the useEffect hook above
    } catch (err) {
      console.error("Error creating/updating profile:", err);

      if (err instanceof ValidationError) {
        setActiveStep(0);

        enqueueSnackbar("Validation error occurred. Please check your input.", {
          variant: "error",
        });
      } else {
        enqueueSnackbar(
          parseErrorMessage(
            err,
            "An unexpected error occurred while creating/updating profile.",
          ),
          { variant: "error" },
        );
      }
    }
  };

  // Determine loading text based on state
  const getLoadingText = () => {
    if (isUploadingToIpfs) {
      return "Uploading to IPFS...";
    }

    if (isSigning) {
      return walletWaitText(transaction.routeKind, "Signing transaction...");
    }

    if (isConfirming) {
      return "Confirming transaction...";
    }

    if (isSyncing) {
      return "Syncing...";
    }

    return "Saving...";
  };

  if (awaitingInviteAccept && parsedReferral) {
    return (
      <Box
        sx={{
          mx: { xs: 2, sm: 4, lg: 19 },
          my: { xs: 2, sm: 3, md: 5 },
        }}
      >
        <Paper
          sx={{ p: { xs: 3, sm: 4 } }}
          data-testid="onboarding-accept-invite"
        >
          <Stack spacing={3}>
            <Typography variant="h6">
              Profile created — accept your invitation
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Your profile is live! Confirm the invitation from{" "}
              {truncateAddress(parsedReferral.inviter)} to link your referral, or
              skip and accept it later from your profile page.
            </Typography>
            <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
              <TransactionButton
                variant="contained"
                onClick={() => void acceptInvitation.execute()}
                loading={acceptInvitation.isLoading}
                loadingText={
                  acceptInvitation.isSigning
                    ? walletWaitText(
                        acceptInvitation.routeKind,
                        "Accepting invitation...",
                      )
                    : "Accepting invitation..."
                }
                routeKind={acceptInvitation.routeKind}
                gas={acceptInvitation.gas}
                gasLoading={acceptInvitation.gasLoading}
                gasError={acceptInvitation.gasError}
                data-testid="onboarding-accept-invite-submit"
              >
                Accept Invitation
              </TransactionButton>
              <Button
                variant="outlined"
                onClick={finishOnboarding}
                disabled={acceptInvitation.isLoading}
                data-testid="onboarding-accept-invite-skip"
              >
                Skip &amp; view profile
              </Button>
            </Stack>
          </Stack>
        </Paper>
      </Box>
    );
  }

  return (
    <Box
      sx={{
        mx: { xs: 2, sm: 4, lg: 19 },
        my: { xs: 2, sm: 3, md: 5 },
      }}
    >
      <Wizard
        title="Account Setup"
        steps={steps}
        activeStep={activeStep}
        onNext={handleNext}
        onBack={handleBack}
        onFinish={handleFinish}
        nextDisabled={
          !form.formState.isValid ||
          Boolean(referralError) ||
          isValidatingReferral ||
          isUploadingToIpfs ||
          isLoading
        }
        showReset={false}
        minHeight={{ xs: 400, sm: 554 }}
        isLoading={isUploadingToIpfs || isLoading}
        loadingText={getLoadingText()}
        payment={transaction}
        showActions={!isWrongNetwork}
        testIdPrefix="onboarding"
      >
        {activeStep === 0 && <AccountInfoStep />}
        {activeStep === 1 && <ReviewStep />}
      </Wizard>
      {/* Toasts handled by notistack */}
    </Box>
  );
};

export const AccountSetupWizard = ({
  onComplete,
  onStayMounted,
}: {
  onComplete?: () => void;
  onStayMounted?: () => void;
}) => {
  const { isConnected } = useAccount();

  if (!isConnected) {
    return null;
  }

  return (
    <AccountSetupProvider>
      <AccountSetupWizardContent
        onComplete={onComplete}
        onStayMounted={onStayMounted}
      />
    </AccountSetupProvider>
  );
};
