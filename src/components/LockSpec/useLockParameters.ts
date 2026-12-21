import { SocietyVipManagerABI } from "@/abis/SocietyVipManager";
import { contracts } from "@/consts/contracts";
import { useChainVar } from "@/hooks/useChainVar";
import { useReadContract } from "wagmi";
import { TierId } from "./types";

export const useLockParameters = () => {
  const vipManagerAddress = useChainVar(contracts.vipManager);
  const enabled = vipManagerAddress !== undefined;

  const read = {
    address: vipManagerAddress,
    abi: SocietyVipManagerABI,
    query: { enabled, staleTime: Infinity },
  } as const;

  const minLockDuration = useReadContract({
    ...read,
    functionName: "MIN_LOCK_DURATION",
  });

  const maxLockDuration = useReadContract({
    ...read,
    functionName: "MAX_LOCK_DURATION",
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
