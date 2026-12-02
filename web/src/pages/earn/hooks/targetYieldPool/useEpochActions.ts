import {
  getEpochActions,
  getEpochPhase,
} from "@vetro-protocol/target-yield-earn";
import { useNowTickingPast } from "hooks/useNowTickingPast";
import type { Address } from "viem";

import { useDepositState } from "./useDepositState";

export function useEpochActions(stakingVaultAddress: Address) {
  const depositState = useDepositState(stakingVaultAddress);
  const epoch = depositState.data?.epoch;
  const now = BigInt(
    useNowTickingPast(
      epoch
        ? [
            epoch.start,
            epoch.end,
            epoch.entryWindow.start,
            epoch.entryWindow.end,
            epoch.accrualInterval.start,
            epoch.accrualInterval.end,
            epoch.exitWindow.start,
            epoch.exitWindow.end,
          ]
        : undefined,
      Number,
    ),
  );

  const state = depositState.data;
  if (state === undefined) {
    return { ...depositState, data: undefined };
  }

  const epochPhase = getEpochPhase({ epoch: state.epoch, now });
  return {
    ...depositState,
    data: {
      actions: depositState.isError
        ? {
            canCancelRedeem: false,
            canRequestDeposit: false,
            canRequestRedeem: false,
          }
        : getEpochActions({ ...state, epochPhase }),
      epochPhase,
    },
  };
}
