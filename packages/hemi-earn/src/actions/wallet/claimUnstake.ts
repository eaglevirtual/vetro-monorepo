import { isAddressValid } from "@vetro-protocol/core";
import { EventEmitter } from "events";
import { toPromiseEvent } from "to-promise-event";
import {
  type Address,
  type TransactionReceipt,
  type WalletClient,
  isAddressEqual,
  zeroAddress,
} from "viem";
import {
  getBalance,
  getBlock,
  waitForTransactionReceipt,
  writeContract,
} from "viem/actions";

import { hemiEarnAgentAbi } from "../../abi/hemiEarnAgentAbi.ts";
import type { ClaimUnstakeEvents } from "../../types.ts";
import { resolveTopUp } from "../../utils.ts";
import { getUnstakeRequest } from "../public/getUnstakeRequest.ts";
import { quoteRedeemFulfillment } from "../public/quoteRedeemFulfillment.ts";

const runClaimUnstake = (
  walletClient: WalletClient,
  {
    address,
    requestId,
  }: {
    address: Address;
    requestId: bigint;
  },
) =>
  async function (emitter: EventEmitter<ClaimUnstakeEvents>) {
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

      const [unstakeRequest, latestBlock] =
        (await Promise.all([
          getUnstakeRequest(walletClient, { address, requestId }),
          getBlock(walletClient),
        ]).catch(() => undefined)) ?? [];

      if (!unstakeRequest || !latestBlock) {
        emitter.emit("tx-failed-validation", "failed to read the request");
        return;
      }

      if (isAddressEqual(unstakeRequest.share, zeroAddress)) {
        emitter.emit("tx-failed-validation", "request not found");
        return;
      }

      // The Agent reverts with UnstakeNotMature before the cooldown ends.
      if (latestBlock.timestamp < unstakeRequest.claimableAt) {
        emitter.emit("tx-failed-validation", "unstake is not claimable yet");
        return;
      }

      // The Agent adds msg.value to the fee stored with the request, so the call
      // reverts when the fee rose above it and nothing tops it up.
      emitter.emit("pre-quote");
      const quotedFee = await quoteRedeemFulfillment(walletClient, {
        address,
        remoteAsset: unstakeRequest.asset,
      }).catch((error: Error) => error);

      if (quotedFee instanceof Error) {
        emitter.emit("quote-failed", quotedFee);
        return;
      }
      emitter.emit("quote-succeeded", quotedFee);

      const value = resolveTopUp({
        quote: quotedFee,
        storedFee: unstakeRequest.nativeFee,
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
        functionName: "claimUnstake",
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
        keyof ClaimUnstakeEvents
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

export const claimUnstake = (...args: Parameters<typeof runClaimUnstake>) =>
  toPromiseEvent<ClaimUnstakeEvents>(runClaimUnstake(...args));
