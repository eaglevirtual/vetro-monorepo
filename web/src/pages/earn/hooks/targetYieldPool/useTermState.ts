import { useTranslation } from "react-i18next";
import { type QueryState, combineQueryResults } from "utils/queries";
import type { Address } from "viem";
import { useAccount } from "wagmi";

import { useCanEntry } from "./useCanEntry";
import { useDepositState } from "./useDepositState";
import { useEpochActions } from "./useEpochActions";

const noGateCheck: QueryState<boolean> = {
  data: true,
  isError: false,
  isLoading: false,
  isPending: false,
};

export function useTermState(stakingVaultAddress: Address) {
  const { address: account } = useAccount();
  const { t } = useTranslation();
  const depositState = useDepositState(stakingVaultAddress);
  const canEntryQuery = useCanEntry(stakingVaultAddress);
  const epochActions = useEpochActions(stakingVaultAddress);

  return combineQueryResults({
    results: [
      depositState,
      account ? canEntryQuery : noGateCheck,
      epochActions,
    ],
    select: ([{ epoch }, canEntry, { actions }]) =>
      canEntry &&
      epoch !== null &&
      actions.canRequestDeposit &&
      epoch.deposits < epoch.maxDeposits
        ? t("pages.earn.fixed-term.open-to-deposits")
        : t("pages.earn.fixed-term.deposits-closed"),
  });
}
