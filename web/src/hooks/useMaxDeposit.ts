import { queryOptions, useQuery } from "@tanstack/react-query";
import { getMaxDeposit } from "@vetro-protocol/gateway/actions";
import { mainnet } from "networks/mainnet";
import type { Address, Chain, Client } from "viem";

import { useEthereumClient } from "./useEthereumClient";

export const maxDepositQueryKey = ({
  chainId,
  gatewayAddress,
  tokenIn,
}: {
  chainId: Chain["id"];
  gatewayAddress: Address;
  tokenIn: Address;
}) => ["max-deposit", chainId, gatewayAddress, tokenIn];

const maxDepositOptions = ({
  chainId,
  client,
  gatewayAddress,
  tokenIn,
}: {
  chainId: Chain["id"];
  client: Client | undefined;
  gatewayAddress: Address;
  tokenIn: Address;
}) =>
  queryOptions({
    enabled: !!client,
    queryFn: async () =>
      (await getMaxDeposit(client!, { address: gatewayAddress, tokenIn })) ??
      null,
    queryKey: maxDepositQueryKey({
      chainId,
      gatewayAddress,
      tokenIn,
    }),
  });

export const useMaxDeposit = function ({
  gatewayAddress,
  tokenIn,
}: {
  gatewayAddress: Address;
  tokenIn: Address;
}) {
  const client = useEthereumClient();

  return useQuery(
    maxDepositOptions({
      chainId: mainnet.id,
      client,
      gatewayAddress,
      tokenIn,
    }),
  );
};
