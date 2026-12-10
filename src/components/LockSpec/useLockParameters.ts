import { SocietyVipManagerTierABI } from "@/abis/SocietyVipManagerTier";
import { contracts, vipManagerVersion } from "@/consts/contracts";
import { useChainVar } from "@/hooks/useChainVar";
import { useReadContract } from "wagmi";
import { TierId } from "./types";

// MIN_LOCK_DURATION, the tier amounts and stakingToken have the same
// signatures on both VIP manager versions, so the tier ABI reads them on
// either. MAX_LOCK_DURATION exists only on the tier version.
export const useLockParameters = () => {
  const vipManagerAddress = useChainVar(contracts.vipManager);
  const version = useChainVar(vipManagerVersion);
  const enabled = vipManagerAddress !== undefined;

  const read = {
    address: vipManagerAddress,
    abi: SocietyVipManagerTierABI,
    query: { enabled, staleTime: Infinity },
  } as const;

  const minLockDuration = useReadContract({
    ...read,
    functionName: "MIN_LOCK_DURATION",
  });

  const maxLockDuration = useReadContract({
    ...read,
    functionName: "MAX_LOCK_DURATION",
    query: { enabled: enabled && version === "tier", staleTime: Infinity },
  });

  const bronzeAmount = useReadContract({
    ...read,
    functionName: "bronzeAmount",
  });
  const silverAmount = useReadContract({
    ...read,
    functionName: "silverAmount",
  });
  const goldAmount = useReadContract({ ...read, functionName: "goldAmount" });

  // The token lock() and upgradeTier() pull with transferFrom; approvals and
  // the balance check use it instead of a hardcoded SPEC address.
  const stakingToken = useReadContract({
    ...read,
    functionName: "stakingToken",
  });

  return {
    version,
    minLockDuration,
    maxLockDuration,
    stakingToken: stakingToken.data,
    tierAmounts: {
      [TierId.BRONZE]: bronzeAmount,
      [TierId.SILVER]: silverAmount,
      [TierId.GOLD]: goldAmount,
    },
    isLoading:
      minLockDuration.isLoading ||
      maxLockDuration.isLoading ||
      bronzeAmount.isLoading ||
      silverAmount.isLoading ||
      goldAmount.isLoading ||
      stakingToken.isLoading,
  };
};
