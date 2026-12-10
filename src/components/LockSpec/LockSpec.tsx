"use client";

import { useMemo, useState } from "react";
import { Stack, Typography } from "@mui/material";
import { TierSelector } from "./TierSelector";
import { LockSummary } from "./LockSummary";
import { TIERS, SPEC_DECIMALS, LOCK_DURATIONS } from "./consts";
import { LockDuration, TierId } from "./types";
import { TransactionButton } from "@/components/Transaction/TransactionButton";
import { DataRow } from "./DataRow";
import { LockDurationPicker } from "./LockDurationPicker";
import { WithTooltip } from "../WithTooltip/WithTooltip";
import { GasEstimation } from "../Transaction/GasEstimation";
import { FormattedNumber } from "../FormattedNumber/FormattedNumber";
import { useLockMutation } from "./useLockMutation";
import { useFullBalanceOf } from "@/hooks/erc20/useFullBalance";
import { useAccount } from "wagmi";
import { SimulationError } from "../Transaction/SimulationError";
import { useLockParameters } from "./useLockParameters";
import { truncateAddress } from "@/utils/string";
import { useCurrentLock } from "./useCurrentLock";
import { getAllowedDurations, lockDurationSeconds } from "./vipManager";
import { UpgradeTier } from "./UpgradeTier";

// Why lock() would revert on the tier-based VIP manager, which allows one
// lock per address. The amount-based version is left to its simulation.
function getLockBlockedReason(
  currentLock: ReturnType<typeof useCurrentLock>,
): string | undefined {
  if (currentLock.version !== "tier") return undefined;
  if (currentLock.canClaim) {
    return "Your previous lock has ended. Claim it on the Claim tab before locking again.";
  }
  if (currentLock.isCommunityGrant) {
    return "This wallet holds a community VIP tier and cannot lock until it expires.";
  }
  return undefined;
}

export const LockSpec = () => {
  const [selectedTierId, setSelectedTierId] = useState<TierId>(TierId.SILVER);
  const [selectedDuration, setSelectedDuration] = useState<LockDuration>(
    LockDuration.THREE_YEARS,
  );

  const {
    version,
    tierAmounts,
    minLockDuration,
    maxLockDuration,
    stakingToken: tokenAddress,
    isLoading,
  } = useLockParameters();

  const { address } = useAccount();
  const currentLock = useCurrentLock({ address });
  const {
    rawBalance: { data: balance },
  } = useFullBalanceOf({
    address,
    tokenAddress,
  });

  const allowedDurations = useMemo(
    () =>
      getAllowedDurations(
        LOCK_DURATIONS,
        minLockDuration.data,
        maxLockDuration.data,
      ),
    [minLockDuration.data, maxLockDuration.data],
  );
  // Falls back to the longest accepted duration if the selected one is
  // outside the contract's bounds.
  const effectiveDuration = allowedDurations.includes(selectedDuration)
    ? selectedDuration
    : (allowedDurations[allowedDurations.length - 1] ?? selectedDuration);

  const selectedTier = useMemo(
    () => TIERS.find((t) => t.id === selectedTierId)!,
    [selectedTierId],
  );

  const durationInSeconds = useMemo(
    () => lockDurationSeconds(effectiveDuration),
    [effectiveDuration],
  );

  const lockBlockedReason = getLockBlockedReason(currentLock);
  const showUpgrade = version === "tier" && currentLock.isLocked;

  const lockMutation = useLockMutation({
    version,
    tierId: selectedTierId,
    amount: tierAmounts[selectedTierId].data,
    durationInSeconds,
    tokenAddress,
    queryKeysToInvalidateOnSuccess: [currentLock.queryKey],
    enabled: !showUpgrade && !lockBlockedReason,
  });

  const canAfford =
    balance !== undefined && tierAmounts[selectedTierId].data !== undefined
      ? balance >= tierAmounts[selectedTierId].data
      : undefined;

  const disabled =
    !canAfford ||
    lockBlockedReason !== undefined ||
    lockMutation.isTransactionPending ||
    lockMutation.isWritingContract ||
    lockMutation.simulation.isFetching ||
    lockMutation.simulation.isError;

  const balanceBlock = (
    <Stack alignItems="center" spacing={0.5}>
      <Typography variant="caption" color="primary.main">
        Your balance
      </Typography>
      <FormattedNumber
        data-testid="lock-spec-balance"
        value={balance}
        scaleDownDecimals={SPEC_DECIMALS}
        minThreshold={1000}
        suffix="SPEC"
        variant="h5"
        color="primary.main"
        sx={{ fontWeight: 700 }}
        hideTooltip
      />
      {/* SPEC and VIP locks stay on the owner wallet, not the Society address. */}
      {address && (
        <Typography variant="caption" color="text.secondary">
          held by your wallet {truncateAddress(address)}
        </Typography>
      )}
    </Stack>
  );

  // The tier-based contract rejects a second lock while one is active
  // (LockAlreadyActive); the way up is upgradeTier.
  if (showUpgrade && currentLock.lock) {
    return (
      <Stack spacing={3}>
        {balanceBlock}
        <UpgradeTier
          lock={currentLock.lock}
          nowSeconds={currentLock.nowSeconds}
          balance={balance}
          tokenAddress={tokenAddress}
          lockQueryKey={currentLock.queryKey}
        />
      </Stack>
    );
  }

  return (
    <Stack spacing={3}>
      {balanceBlock}

      {/* Tier selection */}
      <TierSelector
        selectedTierId={selectedTierId}
        onSelect={setSelectedTierId}
      />

      <DataRow
        label="Time to unlock"
        content={
          <Stack direction="row" alignItems="center" spacing={1}>
            <LockDurationPicker
              selected={effectiveDuration}
              onSelect={setSelectedDuration}
              durations={allowedDurations}
            />
            <WithTooltip
              tooltip="Lock duration determines how long your SPEC tokens will be locked. Longer durations grant more governance influence."
              sx={{ fontSize: "1rem" }}
            />
          </Stack>
        }
      />

      {!disabled && (
        <DataRow
          label="Network fee"
          content={
            <GasEstimation
              routeKind={lockMutation.routeKind}
              value={lockMutation.gas}
              isLoading={lockMutation.gasLoading}
              isError={lockMutation.gasError}
              sx={{ color: "primary.100" }}
            />
          }
        />
      )}

      {lockBlockedReason ? (
        <Typography variant="body2" color="warning.light">
          {lockBlockedReason}
        </Typography>
      ) : (
        <SimulationError error={lockMutation.simulation.error} />
      )}

      {/* Lock button */}
      <TransactionButton
        data-testid="lock-spec-submit"
        variant="contained"
        size="large"
        fullWidth
        disabled={disabled}
        onClick={lockMutation.mutate}
        loading={lockMutation.isTransactionPending || isLoading}
        loadingText={
          lockMutation.isTransactionPending ? "Locking..." : "Loading..."
        }
        simulating={lockMutation.simulation.isFetching}
        sx={{ py: 1.5, fontWeight: 700, letterSpacing: 1 }}
      >
        {!canAfford ? (
          "Insufficient Balance"
        ) : lockMutation.approveRequired ? (
          "Approve and Lock"
        ) : (
          <FormattedNumber
            value={tierAmounts[selectedTierId].data}
            scaleDownDecimals={SPEC_DECIMALS}
            prefix="Lock "
            suffix="SPEC"
            variant="h6"
            compact
          />
        )}
      </TransactionButton>

      {/* Summary */}
      <LockSummary
        tier={selectedTier}
        duration={effectiveDuration}
        amount={tierAmounts[selectedTierId].data}
        isLoading={lockMutation.isTransactionPending || isLoading}
      />
    </Stack>
  );
};
