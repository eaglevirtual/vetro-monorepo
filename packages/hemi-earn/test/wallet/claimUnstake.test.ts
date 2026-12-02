import {
  type Address,
  type TransactionReceipt,
  type WalletClient,
  zeroAddress,
  zeroHash,
} from "viem";
import {
  getBalance,
  getBlock,
  waitForTransactionReceipt,
  writeContract,
} from "viem/actions";
import { mainnet } from "viem/chains";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getUnstakeRequest } from "../../src/actions/public/getUnstakeRequest.ts";
import { quoteRedeemFulfillment } from "../../src/actions/public/quoteRedeemFulfillment.ts";
import { claimUnstake } from "../../src/actions/wallet/claimUnstake.ts";

vi.mock("viem/actions", () => ({
  getBalance: vi.fn(),
  getBlock: vi.fn(),
  waitForTransactionReceipt: vi.fn(),
  writeContract: vi.fn(),
}));

vi.mock("../../src/actions/public/getUnstakeRequest.ts", () => ({
  getUnstakeRequest: vi.fn(),
}));

vi.mock("../../src/actions/public/quoteRedeemFulfillment.ts", () => ({
  quoteRedeemFulfillment: vi.fn(),
}));

const account = "0x1111111111111111111111111111111111111111" as Address;
const asset = "0x2222222222222222222222222222222222222222" as Address;
const share = "0x3333333333333333333333333333333333333333" as Address;

const mockWalletClient = {
  account: { address: account },
  chain: mainnet,
} as unknown as WalletClient;

const validParameters = {
  address: "0x000000000000000000000000000000000000dEaD" as Address,
  requestId: 1n,
};

const unstakeRequest = {
  amountOutMin: 0n,
  asset,
  claimableAt: 1_000n,
  nativeFee: 3n,
  operator: account,
  share,
  shares: 100n,
  unstakingRequestId: 1n,
};

describe("claimUnstake", function () {
  beforeEach(function () {
    vi.mocked(getBalance).mockResolvedValue(1000n);
    vi.mocked(getBlock).mockResolvedValue({
      timestamp: 2_000n,
    } as Awaited<ReturnType<typeof getBlock>>);
    vi.mocked(getUnstakeRequest).mockResolvedValue(unstakeRequest);
    vi.mocked(quoteRedeemFulfillment).mockResolvedValue(10n);
  });

  it("emits 'tx-failed-validation' when wallet client chain is not defined", async function () {
    const walletClientWithoutChain = {
      account: mockWalletClient.account,
    } as WalletClient;

    const { emitter, promise } = claimUnstake(
      walletClientWithoutChain,
      validParameters,
    );

    const onFailedValidation = vi.fn();
    const onUnexpectedError = vi.fn();
    const onSettled = vi.fn();
    emitter.on("tx-failed-validation", onFailedValidation);
    emitter.on("unexpected-error", onUnexpectedError);
    emitter.on("tx-settled", onSettled);

    await promise;

    expect(onFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "chain is not defined on wallet",
    );
    expect(onUnexpectedError).not.toHaveBeenCalled();
    expect(writeContract).not.toHaveBeenCalled();
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("emits 'tx-failed-validation' when wallet client account is not defined", async function () {
    const walletClientWithoutAccount = {
      chain: mainnet,
    } as unknown as WalletClient;

    const { emitter, promise } = claimUnstake(
      walletClientWithoutAccount,
      validParameters,
    );

    const onFailedValidation = vi.fn();
    emitter.on("tx-failed-validation", onFailedValidation);

    await promise;

    expect(onFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "account is not defined on wallet",
    );
  });

  it("emits 'tx-failed-validation' when requestId is zero", async function () {
    const { emitter, promise } = claimUnstake(mockWalletClient, {
      ...validParameters,
      requestId: 0n,
    });

    const onFailedValidation = vi.fn();
    emitter.on("tx-failed-validation", onFailedValidation);

    await promise;

    expect(onFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "invalid requestId",
    );
  });

  it("emits 'tx-failed-validation' when the agent address is the zero address", async function () {
    const { emitter, promise } = claimUnstake(mockWalletClient, {
      ...validParameters,
      address: zeroAddress,
    });

    const onFailedValidation = vi.fn();
    emitter.on("tx-failed-validation", onFailedValidation);

    await promise;

    expect(onFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "invalid agent address",
    );
    expect(writeContract).not.toHaveBeenCalled();
  });

  it("emits 'tx-failed-validation' when the agent address is invalid", async function () {
    const { emitter, promise } = claimUnstake(mockWalletClient, {
      ...validParameters,
      address: "0xnotanaddress" as Address,
    });

    const onFailedValidation = vi.fn();
    emitter.on("tx-failed-validation", onFailedValidation);

    await promise;

    expect(onFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "invalid agent address",
    );
    expect(writeContract).not.toHaveBeenCalled();
  });

  it("happy path: quotes the redeemed asset and sends only the shortfall over the stored fee", async function () {
    const receipt = { status: "success" } as TransactionReceipt;

    vi.mocked(writeContract).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt).mockResolvedValue(receipt);

    const { emitter, promise } = claimUnstake(
      mockWalletClient,
      validParameters,
    );

    const onQuoteSucceeded = vi.fn();
    const onUserSigned = vi.fn();
    const onSucceeded = vi.fn();
    emitter.on("quote-succeeded", onQuoteSucceeded);
    emitter.on("user-signed-tx", onUserSigned);
    emitter.on("tx-transaction-succeeded", onSucceeded);

    await promise;

    expect(onQuoteSucceeded).toHaveBeenCalledExactlyOnceWith(10n);
    expect(onUserSigned).toHaveBeenCalledExactlyOnceWith(zeroHash);
    expect(onSucceeded).toHaveBeenCalledExactlyOnceWith(receipt);
    expect(getUnstakeRequest).toHaveBeenCalledExactlyOnceWith(
      mockWalletClient,
      {
        address: validParameters.address,
        requestId: validParameters.requestId,
      },
    );
    expect(quoteRedeemFulfillment).toHaveBeenCalledExactlyOnceWith(
      mockWalletClient,
      { address: validParameters.address, remoteAsset: asset },
    );
    expect(getBalance).toHaveBeenCalledExactlyOnceWith(mockWalletClient, {
      address: account,
    });
    expect(writeContract).toHaveBeenCalledWith(
      mockWalletClient,
      expect.objectContaining({
        account: mockWalletClient.account,
        address: validParameters.address,
        args: [validParameters.requestId],
        functionName: "claimUnstake",
        value: 7n,
      }),
    );
  });

  it("sends no value and skips the balance read when the stored fee covers the quote", async function () {
    vi.mocked(quoteRedeemFulfillment).mockResolvedValue(3n);
    vi.mocked(writeContract).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt).mockResolvedValue({
      status: "success",
    } as TransactionReceipt);

    const { promise } = claimUnstake(mockWalletClient, validParameters);

    await promise;

    expect(getBalance).not.toHaveBeenCalled();
    expect(writeContract).toHaveBeenCalledWith(
      mockWalletClient,
      expect.objectContaining({ value: 0n }),
    );
  });

  it("emits 'tx-failed-validation' when the unstake request does not exist", async function () {
    vi.mocked(getUnstakeRequest).mockResolvedValue({
      ...unstakeRequest,
      share: zeroAddress,
    });

    const { emitter, promise } = claimUnstake(
      mockWalletClient,
      validParameters,
    );

    const onFailedValidation = vi.fn();
    emitter.on("tx-failed-validation", onFailedValidation);

    await promise;

    expect(onFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "request not found",
    );
    expect(writeContract).not.toHaveBeenCalled();
  });

  it("emits 'tx-failed-validation' when the request read fails", async function () {
    vi.mocked(getUnstakeRequest).mockRejectedValue(new Error("rpc error"));

    const { emitter, promise } = claimUnstake(
      mockWalletClient,
      validParameters,
    );

    const onFailedValidation = vi.fn();
    emitter.on("tx-failed-validation", onFailedValidation);

    await promise;

    expect(onFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "failed to read the request",
    );
    expect(writeContract).not.toHaveBeenCalled();
  });

  it("emits 'tx-failed-validation' and quotes nothing before the cooldown ends", async function () {
    vi.mocked(getBlock).mockResolvedValue({
      timestamp: 999n,
    } as Awaited<ReturnType<typeof getBlock>>);

    const { emitter, promise } = claimUnstake(
      mockWalletClient,
      validParameters,
    );

    const onFailedValidation = vi.fn();
    emitter.on("tx-failed-validation", onFailedValidation);

    await promise;

    expect(onFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "unstake is not claimable yet",
    );
    expect(quoteRedeemFulfillment).not.toHaveBeenCalled();
    expect(writeContract).not.toHaveBeenCalled();
  });

  it("sends the request when the block time equals claimableAt", async function () {
    vi.mocked(getBlock).mockResolvedValue({
      timestamp: 1_000n,
    } as Awaited<ReturnType<typeof getBlock>>);
    vi.mocked(writeContract).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt).mockResolvedValue({
      status: "success",
    } as TransactionReceipt);

    const { promise } = claimUnstake(mockWalletClient, validParameters);

    await promise;

    expect(writeContract).toHaveBeenCalledOnce();
  });

  it("emits 'tx-failed-validation' when the latest block cannot be read", async function () {
    vi.mocked(getBlock).mockRejectedValue(new Error("rpc error"));

    const { emitter, promise } = claimUnstake(
      mockWalletClient,
      validParameters,
    );

    const onFailedValidation = vi.fn();
    emitter.on("tx-failed-validation", onFailedValidation);

    await promise;

    expect(onFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "failed to read the request",
    );
    expect(writeContract).not.toHaveBeenCalled();
  });

  it("emits 'quote-failed' when the quote throws", async function () {
    const error = new Error("quote error");
    vi.mocked(quoteRedeemFulfillment).mockRejectedValue(error);

    const { emitter, promise } = claimUnstake(
      mockWalletClient,
      validParameters,
    );

    const onQuoteFailed = vi.fn();
    const onSettled = vi.fn();
    emitter.on("quote-failed", onQuoteFailed);
    emitter.on("tx-settled", onSettled);

    await promise;

    expect(onQuoteFailed).toHaveBeenCalledExactlyOnceWith(error);
    expect(writeContract).not.toHaveBeenCalled();
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("emits 'tx-failed' when the receipt wait fails", async function () {
    const error = new Error("receipt timeout");
    vi.mocked(getBalance).mockResolvedValue(1000n);
    vi.mocked(writeContract).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt).mockRejectedValue(error);

    const { emitter, promise } = claimUnstake(
      mockWalletClient,
      validParameters,
    );

    const onFailed = vi.fn();
    const onSucceeded = vi.fn();
    const onReverted = vi.fn();
    const onSettled = vi.fn();
    emitter.on("tx-failed", onFailed);
    emitter.on("tx-transaction-succeeded", onSucceeded);
    emitter.on("tx-transaction-reverted", onReverted);
    emitter.on("tx-settled", onSettled);

    await promise;

    expect(onFailed).toHaveBeenCalledExactlyOnceWith(error);
    expect(onSucceeded).not.toHaveBeenCalled();
    expect(onReverted).not.toHaveBeenCalled();
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("emits 'tx-transaction-reverted' when receipt is reverted", async function () {
    const receipt = { status: "reverted" } as TransactionReceipt;

    vi.mocked(getBalance).mockResolvedValue(1000n);
    vi.mocked(writeContract).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt).mockResolvedValue(receipt);

    const { emitter, promise } = claimUnstake(
      mockWalletClient,
      validParameters,
    );

    const onReverted = vi.fn();
    emitter.on("tx-transaction-reverted", onReverted);

    await promise;

    expect(onReverted).toHaveBeenCalledExactlyOnceWith(receipt);
  });

  it("emits 'user-signing-tx-error' when signing fails", async function () {
    const error = new Error("user rejected");
    vi.mocked(getBalance).mockResolvedValue(1000n);
    vi.mocked(writeContract).mockRejectedValue(error);

    const { emitter, promise } = claimUnstake(
      mockWalletClient,
      validParameters,
    );

    const onSigningError = vi.fn();
    emitter.on("user-signing-tx-error", onSigningError);

    await promise;

    expect(onSigningError).toHaveBeenCalledExactlyOnceWith(error);
  });

  it("emits 'tx-failed-validation' when the balance is below the fee top-up", async function () {
    vi.mocked(getBalance).mockResolvedValue(6n);

    const { emitter, promise } = claimUnstake(
      mockWalletClient,
      validParameters,
    );

    const onFailedValidation = vi.fn();
    emitter.on("tx-failed-validation", onFailedValidation);

    await promise;

    expect(onFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "insufficient balance for fee",
    );
    expect(writeContract).not.toHaveBeenCalled();
  });

  it("sends the request when the balance equals the fee top-up", async function () {
    vi.mocked(getBalance).mockResolvedValue(7n);
    vi.mocked(writeContract).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt).mockResolvedValue({
      status: "success",
    } as TransactionReceipt);

    const { promise } = claimUnstake(mockWalletClient, validParameters);

    await promise;

    expect(writeContract).toHaveBeenCalledExactlyOnceWith(
      mockWalletClient,
      expect.objectContaining({ value: 7n }),
    );
  });
});
