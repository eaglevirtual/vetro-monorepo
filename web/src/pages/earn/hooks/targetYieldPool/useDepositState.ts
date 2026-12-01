import { useQueries } from "@tanstack/react-query";
import { useEthereumClient } from "hooks/useEthereumClient";
import { type QueryState, combineQueryResults } from "utils/queries";
import type { Address } from "viem";

import { combineWithEpochId } from "./combineWithEpochId";
import { type Epoch, epochOptions } from "./useEpoch";
import { epochIdOptions, useEpochId } from "./useEpochId";
import { isPausedOptions } from "./useIsPaused";
import { isShutdownOptions } from "./useIsShutdown";
import { isTerminatedOptions } from "./useIsTerminated";

export const combineDepositState = ([
  epochId,
  epoch,
  isPaused,
  isShutdown,
  isTerminated,
]: [
  QueryState<bigint>,
  QueryState<Epoch>,
  QueryState<boolean>,
  QueryState<boolean>,
  QueryState<boolean>,
]) =>
  combineQueryResults({
    results: [
      epochId,
      combineWithEpochId({ epochId, query: epoch }),
      isPaused,
      isShutdown,
      isTerminated,
    ],
    select: ([
      ,
      epochData,
      isPausedData,
      isShutdownData,
      isTerminatedData,
    ]) => ({
      epoch: epochData,
      isPaused: isPausedData,
      isShutdown: isShutdownData,
      isTerminated: isTerminatedData,
    }),
  });

export function useDepositState(stakingVaultAddress: Address) {
  const client = useEthereumClient();
  const epochId = useEpochId(stakingVaultAddress);

  return useQueries({
    combine: combineDepositState,
    queries: [
      epochIdOptions({ client, stakingVaultAddress }),
      epochOptions({ client, epochId: epochId.data, stakingVaultAddress }),
      isPausedOptions({ client, stakingVaultAddress }),
      isShutdownOptions({ client, stakingVaultAddress }),
      isTerminatedOptions({ client, stakingVaultAddress }),
    ],
  });
}
