import type { getEpochPhase } from "./getEpochPhase.ts";

export const getEpochActions = ({
  epochPhase,
  isPaused,
  isShutdown,
  isTerminated,
}: {
  epochPhase: ReturnType<typeof getEpochPhase>;
  isPaused: boolean;
  isShutdown: boolean;
  isTerminated: boolean;
}) => ({
  canCancelRedeem: epochPhase.isInExitWindow,
  canRequestDeposit:
    !isPaused && !isShutdown && !isTerminated && epochPhase.isInEntryWindow,
  canRequestRedeem: !isShutdown && (isTerminated || epochPhase.isInExitWindow),
});
