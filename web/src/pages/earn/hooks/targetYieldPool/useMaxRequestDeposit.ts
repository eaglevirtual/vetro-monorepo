import { queryOptions } from "@tanstack/react-query";
import { getMaxRequestDeposit } from "@vetro-protocol/target-yield-earn/actions";
import type { Address, Client } from "viem";

export const maxRequestDepositQueryKey = ({
  account,
  canRequestDeposit,
  stakingVaultAddress,
}: {
  account: Address | undefined;
  canRequestDeposit: boolean | undefined;
  stakingVaultAddress: Address;
}) => [
  "target-yield-pool-max-request-deposit",
  account,
  stakingVaultAddress,
  canRequestDeposit,
];

export const maxRequestDepositOptions = ({
  account,
  canRequestDeposit,
  client,
  stakingVaultAddress,
}: {
  account: Address | undefined;
  canRequestDeposit: boolean | undefined;
  client: Client | undefined;
  stakingVaultAddress: Address;
}) =>
  queryOptions({
    enabled: !!account && !!client && canRequestDeposit !== undefined,
    queryFn: () =>
      getMaxRequestDeposit(client!, {
        address: stakingVaultAddress,
        controller: account!,
        owner: account!,
      }),
    queryKey: maxRequestDepositQueryKey({
      account,
      canRequestDeposit,
      stakingVaultAddress,
    }),
  });
