import {
  type Address,
  BaseError,
  type Client,
  type Hash,
  type Transaction,
  type TransactionReceipt,
  UserRejectedRequestError,
  WaitForTransactionReceiptTimeoutError,
} from "viem";
import {
  type ReplacementReturnType,
  waitForTransactionReceipt,
} from "viem/actions";

import { FlowError } from "./errors.ts";
import { toCall } from "./sent.ts";
import type { StepState } from "./types.ts";

type PendingState = Extract<StepState, { status: "pending" }>;

type TrackEvent =
  | { call: PendingState["call"]; nonce: number; type: "seen" }
  | { hash: Hash; type: "repriced" }
  | { receipt: TransactionReceipt; type: "included" }
  | { receipt: TransactionReceipt; type: "cancelled" }
  | { receipt: TransactionReceipt; transaction: Transaction; type: "replaced" }
  | { error: Error; type: "lost" };

export const isUserRejection = (error: unknown) =>
  error instanceof BaseError &&
  error.walk((cause) => cause instanceof UserRejectedRequestError) !== null;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const toEvents = function ({
  receipt,
  replacement,
}: {
  receipt: TransactionReceipt;
  replacement: ReplacementReturnType | undefined;
}): TrackEvent[] {
  if (!replacement) {
    return [{ receipt, type: "included" }];
  }
  if (replacement.reason === "repriced") {
    return [
      { hash: replacement.transaction.hash, type: "repriced" },
      { receipt, type: "included" },
    ];
  }
  if (replacement.reason === "cancelled") {
    return [{ receipt, type: "cancelled" }];
  }
  return [{ receipt, transaction: replacement.transaction, type: "replaced" }];
};

export const trackTransaction = async function ({
  account,
  lostAfterMs,
  onEvent,
  publicClient,
  readTransaction,
  signal,
  state,
}: {
  account: Address;
  lostAfterMs: number;
  onEvent: (event: TrackEvent) => void;
  publicClient: Client;
  readTransaction: (hash: Hash) => Promise<Transaction | undefined>;
  signal: AbortSignal;
  state: PendingState;
}) {
  let { call, nonce } = state;
  if (nonce === undefined) {
    const transaction = await readTransaction(state.hash);
    if (signal.aborted) {
      return;
    }
    if (transaction) {
      ({ nonce } = transaction);
      call = toCall(transaction);
      onEvent({ call, nonce, type: "seen" });
    }
  }
  const deadline = Date.now() + lostAfterMs;
  while (!signal.aborted) {
    let replacement: ReplacementReturnType | undefined;
    try {
      const receipt = await waitForTransactionReceipt(publicClient, {
        hash: state.hash,
        onReplaced(response) {
          replacement = response;
        },
        replacement:
          nonce === undefined
            ? undefined
            : {
                from: account,
                input: call?.data,
                nonce,
                to: call?.to,
                value: call?.value,
              },
        signal,
        timeout: Math.max(1, deadline - Date.now()),
      });
      toEvents({ receipt, replacement }).forEach(onEvent);
      return;
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      if (error instanceof WaitForTransactionReceiptTimeoutError) {
        onEvent({
          error: new FlowError({
            code: "receipt-timeout",
            message: `The transaction has no receipt after ${Math.round(lostAfterMs / 1000)} s. Check your wallet, then check again or abandon.`,
          }),
          type: "lost",
        });
        return;
      }
      // An RPC error is not an answer: wait again.
      await sleep(publicClient.pollingInterval);
    }
  }
};
