"use client";

import { useMemo, useState } from "react";
import { Address } from "viem";
import { Skeleton, Stack, Typography } from "@mui/material";
import { QueryKey } from "@tanstack/react-query";
import { TransactionButton } from "@/components/Transaction/TransactionButton";
import { formatDateInSeconds } from "@/utils/date";
import { FormattedNumber } from "../FormattedNumber/FormattedNumber";
import { GasEstimation } from "../Transaction/GasEstimation";
import { SimulationError } from "../Transaction/SimulationError";
import { DataRow } from "./DataRow";
import { SPEC_DECIMALS, TIERS } from "./consts";
import { TierSelector } from "./TierSelector";
import { TierId } from "./types";
import { useLockParameters } from "./useLockParameters";
import { useUpgradeTierMutation } from "./useUpgradeTierMutation";
import { DecodedLock, getUpgradeTargets } from "./vipManager";

interface UpgradeTierProps {
  lock: DecodedLock;
  nowSeconds: bigint;
  balance?: bigint;
  tokenAddress?: Address;
  lockQueryKey: QueryKey;
}

/**
 * Shown instead of the lock form while a lock is active on the tier-based
 * VIP manager. upgradeTier() moves the lock to a higher tier for the
 * difference in amount and keeps its unlock time.
 */
export const UpgradeTier = ({
  lock,
  nowSeconds,
  balance,
  tokenAddress,
  lockQueryKey,
}: UpgradeTierProps) => {
  const { version, tierAmounts } = useLockParameters();

  const amounts = {
    [TierId.BRONZE]: tierAmounts[TierId.BRONZE].data,
    [TierId.SILVER]: tierAmounts[TierId.SILVER].data,
    [TierId.GOLD]: tierAmounts[TierId.GOLD].data,
  };
  const targets = getUpgradeTargets(version, lock, nowSeconds, amounts);
  // getUpgradeTargets drops tiers whose amount has not loaded, so an empty
  // list only means "already at the top" once every amount is known.
  const tierReads = Object.values(tierAmounts);
  const amountsLoaded = tierReads.every((read) => read.data !== undefined);
  const amountsError = tierReads.some(
    (read) => read.data === undefined && read.isError,
  );

  const [pickedTierId, setPickedTierId] = useState<TierId | undefined>();
  const targetTierId =
    pickedTierId && targets.includes(pickedTierId) ? pickedTierId : targets[0];
  const targetAmount =
    targetTierId !== undefined ? amounts[targetTierId] : undefined;
  const topUp =
    targetAmount !== undefined ? targetAmount - lock.amount : undefined;

  const currentTierName = useMemo(
    () => TIERS.find((t) => t.id === lock.tierId)?.name ?? "—",
    [lock.tierId],
  );
  const targetTierName = TIERS.find((t) => t.id === targetTierId)?.name;

  const upgradeMutation = useUpgradeTierMutation({
    lock,
    targetTierId,
    targetAmount,
    tokenAddress,
    queryKeysToInvalidateOnSuccess: [lockQueryKey],
    enabled: targetTierId !== undefined,
  });

  const canAfford =
    balance !== undefined && topUp !== undefined ? balance >= topUp : undefined;

  const disabled =
    targetTierId === undefined ||
    !canAfford ||
    upgradeMutation.isTransactionPending ||
    upgradeMutation.isWritingContract ||
    upgradeMutation.simulation.isFetching ||
    upgradeMutation.simulation.isError;

  return (
    <Stack spacing={3} data-testid="lock-spec-upgrade">
      <Stack spacing={0.75}>
        <DataRow
          label="Current tier"
          content={
            <Typography variant="body2" color="text.primary">
              {currentTierName}
            </Typography>
          }
        />
        <DataRow
          label="Locked"
          content={
            <FormattedNumber
              value={lock.amount}
              scaleDownDecimals={SPEC_DECIMALS}
              suffix="SPEC"
              variant="body2"
              color="text.primary"
              compact
            />
          }
        />
        <DataRow
          label="Unlock date"
          content={
            <Typography variant="body2" color="text.primary">
              {formatDateInSeconds(lock.unlockTime)}
            </Typography>
          }
        />
      </Stack>

      {!amountsLoaded ? (
        amountsError ? (
          <Typography
            variant="body2"
            color="error.main"
            data-testid="lock-spec-upgrade-error"
          >
            Could not load the tier amounts. Reload the page to try again.
          </Typography>
        ) : (
          <Skeleton
            variant="rounded"
            height={48}
            data-testid="lock-spec-upgrade-loading"
          />
        )
      ) : targetTierId === undefined ? (
        <Typography variant="body2" color="primary.main">
          Your lock is at the highest tier. You can claim your SPEC on the Claim
          tab once it unlocks.
        </Typography>
      ) : (
        <>
          <TierSelector
            selectedTierId={targetTierId}
            onSelect={setPickedTierId}
            tierIds={targets}
          />

          <Typography variant="body2" color="text.secondary">
            Upgrading adds the difference to your lock. The unlock date stays
            the same.
          </Typography>

          {!disabled && (
            <DataRow
              label="Network fee"
              content={
                <GasEstimation
                  routeKind={upgradeMutation.routeKind}
                  value={upgradeMutation.gas}
                  isLoading={upgradeMutation.gasLoading}
                  isError={upgradeMutation.gasError}
                  sx={{ color: "primary.100" }}
                />
              }
            />
          )}

          <SimulationError error={upgradeMutation.simulation.error} />

          <TransactionButton
            data-testid="lock-spec-upgrade-submit"
            variant="contained"
            size="large"
            fullWidth
            disabled={disabled}
            onClick={upgradeMutation.mutate}
            loading={upgradeMutation.isTransactionPending}
            loadingText="Upgrading..."
            simulating={upgradeMutation.simulation.isFetching}
            sx={{ py: 1.5, fontWeight: 700, letterSpacing: 1 }}
          >
            {!canAfford ? (
              "Insufficient Balance"
            ) : upgradeMutation.approveRequired ? (
              `Approve and Upgrade to ${targetTierName}`
            ) : (
              <FormattedNumber
                value={topUp}
                scaleDownDecimals={SPEC_DECIMALS}
                prefix={`Upgrade to ${targetTierName}: add `}
                suffix="SPEC"
                variant="h6"
                compact
              />
            )}
          </TransactionButton>
        </>
      )}
    </Stack>
  );
};
