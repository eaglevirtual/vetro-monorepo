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
  waitForTransactionReceipt,
  writeContract,
} from "viem/actions";

import { hemiEarnAgentAbi } from "../../abi/hemiEarnAgentAbi.ts";
import type { RetryRequestEvents } from "../../types.ts";
import { decodeRequestMessage, resolveTopUp } from "../../utils.ts";
import { getFailedRequest } from "../public/getFailedRequest.ts";
import { quoteDepositFulfillment } from "../public/quoteDepositFulfillment.ts";
import { quoteRedeemFulfillment } from "../public/quoteRedeemFulfillment.ts";
import { resolveIsInstant } from "../public/resolveIsInstant.ts";

// Agent.retry runs the request again, and a successful run sends tokens back to Hemi:
// the shares for a deposit, the assets for an instant redeem. A cooldown redeem only
// stores an unstake request, so it sends nothing and needs no quote.
const readRetryRequest = async function ({
  address,
  client,
  requestId,
}: {
  address: Address;
  client: Client;
  requestId: bigint;
}) {
  const failedRequest = await getFailedRequest(client, { address, requestId });

  if (isAddressEqual(failedRequest.tokenIn, zeroAddress)) {
    return undefined;
  }

  const request = decodeRequestMessage(failedRequest.msg);
  const { nativeFee: storedFee, tokenIn } = failedRequest;

  const quoteShare = (remoteShare: Address) => () =>
    quoteDepositFulfillment(client, { address, remoteShare });

  if (request.kind === "deposit") {
    return { quote: quoteShare(request.remoteShare), storedFee };
  }

  // The Agent decides from the live vault state, not from the stored flag. On a
  // mismatch it cancels the request and sends the shares (tokenIn) back.
  const isInstant = await resolveIsInstant(client, {
    address: tokenIn,
    caller: request.caller,
  });

  if (isInstant !== request.isInstant) {
    return { quote: quoteShare(tokenIn), storedFee };
  }

  if (isInstant) {
    return {
      quote: () =>
        quoteRedeemFulfillment(client, {
          address,
          remoteAsset: request.tokenOut,
        }),
      storedFee,
    };
  }

  return { quote: undefined, storedFee };
};

const runRetryRequest = (
  walletClient: WalletClient,
  {
    address,
    requestId,
  }: {
    address: Address;
    requestId: bigint;
  },
) =>
  async function (emitter: EventEmitter<RetryRequestEvents>) {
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

      const retryRequestData = await readRetryRequest({
        address,
        client: walletClient,
        requestId,
      }).catch(() => null);

      if (retryRequestData === null) {
        emitter.emit("tx-failed-validation", "failed to read the request");
        return;
      }

      if (!retryRequestData) {
        emitter.emit("tx-failed-validation", "request not found");
        return;
      }

      let value = 0n;

      if (retryRequestData.quote) {
        // The Agent adds msg.value to the fee stored with the request, so the call
        // reverts when the fee rose above it and nothing tops it up.
        emitter.emit("pre-quote");
        const quotedFee = await retryRequestData
          .quote()
          .catch((error: Error) => error);

        if (quotedFee instanceof Error) {
          emitter.emit("quote-failed", quotedFee);
          return;
        }
        emitter.emit("quote-succeeded", quotedFee);

        value = resolveTopUp({
          quote: quotedFee,
          storedFee: retryRequestData.storedFee,
        });
      }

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
        functionName: "retry",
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
        keyof RetryRequestEvents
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

export const retryRequest = (...args: Parameters<typeof runRetryRequest>) =>
  toPromiseEvent<RetryRequestEvents>(runRetryRequest(...args));
