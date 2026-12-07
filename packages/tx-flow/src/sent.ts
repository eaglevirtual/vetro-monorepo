import {
  type Address,
  type Hash,
  type Hex,
  isAddressEqual,
  type Transaction,
} from "viem";
import { getTransaction } from "viem/actions";

import type { StepState, WalletClient } from "./types.ts";

type PendingState = Extract<StepState, { status: "pending" }>;

export const toCall = (transaction: Transaction): PendingState["call"] => ({
  data: transaction.input.toLowerCase() as Hex,
  to: transaction.to,
  value: transaction.value,
});

const withTimeout = <Value>(promise: Promise<Value>, ms: number) =>
  Promise.race([
    promise,
    new Promise<undefined>(function (resolve) {
      setTimeout(() => resolve(undefined), ms);
    }),
  ]);

export const createTransactionReader = function ({
  account,
  walletClient,
}: {
  account: Address;
  walletClient: WalletClient;
}) {
  const timeoutMs = Math.max(walletClient.pollingInterval, 1000);
  return (hash: Hash) =>
    withTimeout(
      getTransaction(walletClient, { hash }).catch(() => undefined),
      timeoutMs,
    ).then((transaction) =>
      transaction && isAddressEqual(transaction.from, account)
        ? transaction
        : undefined,
    );
};
