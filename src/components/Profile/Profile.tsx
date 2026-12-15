"use client";

import { AccountSetupWizard } from "@/components/AccountSetup/AccountSetupWizard";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAccount } from "wagmi";
import { useWagmiReady } from "@/atoms/wagmiReady";
import { AccountDetails } from "@/components/AccountSetup/AccountDetails";
import { AccountSkeleton } from "@/components/AccountSetup/AccountSkeleton";
import { ErrorBoundary } from "@/components/ErrorBoundary/ErrorBoundary";
import { ErrorDisplay } from "@/components/ErrorBoundary/ErrorDisplay";
import { Button } from "@mui/material";
import { parseAsBoolean, useQueryState } from "nuqs";
import { ContentGuard } from "../Bubbles/ContentGuard";
import { useUserQuery } from "@/data/users/useUserQuery";
import { profileView } from "./profileView";

export const Profile = () => {
  const [accountSetupOpen, setAccountSetupOpen] = useQueryState(
    "setupOpen",
    parseAsBoolean.withDefault(false),
  );
  // Keeps the setup wizard mounted across profile creation when a post-profile
  // step (e.g. referral invitation acceptance) is still running for this address.
  const [wizardMountedForAddress, setWizardMountedForAddress] = useState<
    string | null
  >(null);

  const wagmiReady = useWagmiReady();
  const { address } = useAccount();
  const user = useUserQuery(address);
  const shownAddress = useRef(address);

  // Close the setup when the connected account goes away (disconnect or
  // switching accounts). address is undefined while wagmi reconnects, so
  // restoring the connection preserves setupOpen from the URL.
  useEffect(() => {
    const previous = shownAddress.current;
    shownAddress.current = address;
    if (previous && previous.toLowerCase() !== address?.toLowerCase()) {
      setAccountSetupOpen(false);
    }
  }, [address, setAccountSetupOpen]);

  const handleWizardStayMounted = useCallback(() => {
    if (address) {
      setWizardMountedForAddress(address.toLowerCase());
    }
  }, [address]);

  const handleWizardComplete = useCallback(() => {
    setWizardMountedForAddress(null);
    void setAccountSetupOpen(false);
  }, [setAccountSetupOpen]);

  const view = profileView({
    wagmiReady,
    isLoading: user.isLoading,
    isError: user.isError,
    hasData: user.data !== undefined,
  });

  if (view === "loading") {
    return <AccountSkeleton />;
  }

  if (view === "error") {
    return (
      <ErrorDisplay
        error={user.error}
        action={
          <Button onClick={() => user.refetch()} variant="contained">
            Retry
          </Button>
        }
      />
    );
  }

  const keepWizardMounted = Boolean(
    accountSetupOpen &&
      address &&
      wizardMountedForAddress === address.toLowerCase(),
  );
  const showWizard =
    keepWizardMounted || (!user.data?.profile && accountSetupOpen);

  return (
    <ErrorBoundary>
      <ContentGuard
        requireNetwork={!user.data?.profile || showWizard}
        keepMountedOnWrongNetwork
        requireAccount={!accountSetupOpen}
        sx={{
          paddingX: { xs: 3, md: 6 },
          paddingY: { xs: 5, md: 7 },
          overflow: "hidden",
        }}
      >
        {showWizard ? (
          <AccountSetupWizard
            onStayMounted={handleWizardStayMounted}
            onComplete={handleWizardComplete}
          />
        ) : user.data?.profile ? (
          <AccountDetails />
        ) : null}
      </ContentGuard>
    </ErrorBoundary>
  );
};
