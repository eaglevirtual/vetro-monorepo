import { isAddressValid } from "@vetro-protocol/core";
import { EventEmitter } from "events";
import { toPromiseEvent } from "to-promise-event";
import {
  type Address,
  type Client,
  type TransactionReceipt,
  type WalletClient,
  isAddressEqual,
  zeroAddress,
} from "viem";
import {
  getBalance,
  readContract,
  waitForTransactionReceipt,
  writeContract,
} from "viem/actions";

import { hemiEarnAgentAbi } from "../../abi/hemiEarnAgentAbi.ts";
import type { CancelRequestEvents } from "../../types.ts";
import { decodeRequestMessage, resolveTopUp } from "../../utils.ts";
import { getFailedRequest } from "../public/getFailedRequest.ts";
import { getUnstakeRequest } from "../public/getUnstakeRequest.ts";
import { quoteDepositFulfillment } from "../public/quoteDepositFulfillment.ts";
import { quoteRedeemFulfillment } from "../public/quoteRedeemFulfillment.ts";

// Agent.cancel sends back the tokens of a failed request (tokenIn) or, for a request
// in cooldown, the unstaked shares; each one stores the fee that the send starts from
// and the operator allowed to cancel it.
const readCancelRequest = async function ({
  address,
  client,
  requestId,
}: {
  address: Address;
  client: Client;
  requestId: bigint;
}) {
  const failedRequest = await getFailedRequest(client, { address, requestId });

  if (!isAddressEqual(failedRequest.tokenIn, zeroAddress)) {
    return {
      operator: decodeRequestMessage(failedRequest.msg).operator,
      quote: () =>
        quoteRedeemFulfillment(client, {
          address,
          remoteAsset: failedRequest.tokenIn,
        }),
      storedFee: failedRequest.nativeFee,
    };
  }

  const unstakeRequest = await getUnstakeRequest(client, {
    address,
    requestId,
  });

  if (!isAddressEqual(unstakeRequest.share, zeroAddress)) {
    return {
      operator: unstakeRequest.operator,
      quote: () =>
        quoteDepositFulfillment(client, {
          address,
          remoteShare: unstakeRequest.share,
        }),
      storedFee: unstakeRequest.nativeFee,
    };
  }

  return undefined;
};

// The Agent reverts with InvalidSender unless the caller is the operator or a keeper.
const canCancel = async function ({
  address,
  caller,
  client,
  operator,
}: {
  address: Address;
  caller: Address;
  client: Client;
  operator: Address;
}) {
  if (isAddressEqual(caller, operator)) {
    return true;
  }

  return readContract(client, {
    abi: hemiEarnAgentAbi,
    address,
    args: [caller],
    functionName: "isKeeper",
  });
};

const runCancelRequest = (
  walletClient: WalletClient,
  {
    address,
    requestId,
  }: {
    address: Address;
    requestId: bigint;
  },
) =>
  async function (emitter: EventEmitter<CancelRequestEvents>) {
    try {
      const { account, chain } = walletClient;
      if (!chain) {
        emitter.emit("tx-failed-validation", "chain is not defined on wallet");
        return;
      }

      if (!account) {
        emitter.emit(
          "tx-failed-validation",
          "account is not defined on wallet",
        );
        return;
      }

      if (!isAddressValid(address)) {
        emitter.emit("tx-failed-validation", "invalid agent address");
        return;
      }

      if (requestId <= 0n) {
        emitter.emit("tx-failed-validation", "invalid requestId");
        return;
      }

      const cancelRequestData = await readCancelRequest({
        address,
        client: walletClient,
        requestId,
      }).catch(() => null);

      if (cancelRequestData === null) {
        emitter.emit("tx-failed-validation", "failed to read the request");
        return;
      }

      if (!cancelRequestData) {
        emitter.emit("tx-failed-validation", "request not found");
        return;
      }

      const isAllowed = await canCancel({
        address,
        caller: account.address,
        client: walletClient,
        operator: cancelRequestData.operator,
      }).catch(() => null);

      if (isAllowed === null) {
        emitter.emit("tx-failed-validation", "failed to read the request");
        return;
      }

      if (!isAllowed) {
        emitter.emit(
          "tx-failed-validation",
          "caller is not the request operator or a keeper",
        );
        return;
      }

      // The Agent adds msg.value to the fee stored with the request, so the call
      // reverts when the fee rose above it and nothing tops it up.
      emitter.emit("pre-quote");
      const quotedFee = await cancelRequestData
        .quote()
        .catch((error: Error) => error);

      if (quotedFee instanceof Error) {
        emitter.emit("quote-failed", quotedFee);
        return;
      }
      emitter.emit("quote-succeeded", quotedFee);

      const value = resolveTopUp({
        quote: quotedFee,
        storedFee: cancelRequestData.storedFee,
      });

      if (value > 0n) {
        const balance = await getBalance(walletClient, {
          address: account.address,
        });
        if (balance < value) {
          emitter.emit("tx-failed-validation", "insufficient balance for fee");
          return;
        }
      }

      emitter.emit("pre-tx");

      const txHash = await writeContract(walletClient, {
        abi: hemiEarnAgentAbi,
        account,
        address,
        args: [requestId],
        chain,
        functionName: "cancel",
        value,
      }).catch(function (error: Error) {
        emitter.emit("user-signing-tx-error", error);
      });

      if (!txHash) {
        return;
      }

      emitter.emit("user-signed-tx", txHash);

      const receipt = await waitForTransactionReceipt(walletClient, {
        hash: txHash,
      }).catch(function (error: Error) {
        emitter.emit("tx-failed", error);
      });

      if (!receipt) {
        return;
      }

      const eventMap: Record<
        TransactionReceipt["status"],
        keyof CancelRequestEvents
      > = {
        reverted: "tx-transaction-reverted",
        success: "tx-transaction-succeeded",
      };

      emitter.emit(eventMap[receipt.status], receipt);
    } catch (error) {
      emitter.emit("unexpected-error", error as Error);
    } finally {
      emitter.emit("tx-settled");
    }
  };

export const cancelRequest = (...args: Parameters<typeof runCancelRequest>) =>
  toPromiseEvent<CancelRequestEvents>(runCancelRequest(...args));
