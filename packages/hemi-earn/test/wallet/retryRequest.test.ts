import {
  type Address,
  type TransactionReceipt,
  type WalletClient,
  encodePacked,
  zeroAddress,
  zeroHash,
} from "viem";
import {
  getBalance,
  waitForTransactionReceipt,
  writeContract,
} from "viem/actions";
import { mainnet } from "viem/chains";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getFailedRequest } from "../../src/actions/public/getFailedRequest.ts";
import { quoteDepositFulfillment } from "../../src/actions/public/quoteDepositFulfillment.ts";
import { quoteRedeemFulfillment } from "../../src/actions/public/quoteRedeemFulfillment.ts";
import { resolveIsInstant } from "../../src/actions/public/resolveIsInstant.ts";
import { retryRequest } from "../../src/actions/wallet/retryRequest.ts";

vi.mock("viem/actions", () => ({
  getBalance: vi.fn(),
  waitForTransactionReceipt: vi.fn(),
  writeContract: vi.fn(),
}));

vi.mock("../../src/actions/public/getFailedRequest.ts", () => ({
  getFailedRequest: vi.fn(),
}));

vi.mock("../../src/actions/public/quoteDepositFulfillment.ts", () => ({
  quoteDepositFulfillment: vi.fn(),
}));

vi.mock("../../src/actions/public/quoteRedeemFulfillment.ts", () => ({
  quoteRedeemFulfillment: vi.fn(),
}));

vi.mock("../../src/actions/public/resolveIsInstant.ts", () => ({
  resolveIsInstant: vi.fn(),
}));

const account = "0x1111111111111111111111111111111111111111" as Address;
const tokenIn = "0x2222222222222222222222222222222222222222" as Address;
const remoteShare = "0x3333333333333333333333333333333333333333" as Address;
const tokenOut = "0x4444444444444444444444444444444444444444" as Address;
// The redeem caller differs from the wallet account, as the Router caller may not be the retrier.
const redeemCaller = "0x5555555555555555555555555555555555555555" as Address;

const mockWalletClient = {
  account: { address: account },
  chain: mainnet,
} as unknown as WalletClient;

const validParameters = {
  address: "0x000000000000000000000000000000000000dEaD" as Address,
  requestId: 1n,
};

// Same packed layouts as the Agent's CrossChainMessages.encodeDepositRequest and encodeRedeemRequest.
const depositMessage = encodePacked(
  ["uint8", "uint256", "address", "address", "address", "uint256"],
  [1, 1n, account, account, remoteShare, 5n],
);

const redeemMessage = (isInstant: boolean) =>
  encodePacked(
    ["uint8", "uint256", "address", "address", "address", "uint256", "bool"],
    [2, 1n, redeemCaller, account, tokenOut, 5n, isInstant],
  );

const failedRequest = {
  amountIn: 100n,
  msg: depositMessage,
  nativeFee: 3n,
  tokenIn,
};

describe("retryRequest", function () {
  beforeEach(function () {
    vi.mocked(getBalance).mockResolvedValue(1000n);
    vi.mocked(getFailedRequest).mockResolvedValue(failedRequest);
    vi.mocked(quoteDepositFulfillment).mockResolvedValue(10n);
    vi.mocked(quoteRedeemFulfillment).mockResolvedValue(10n);
    vi.mocked(resolveIsInstant).mockResolvedValue(true);
  });

  it("emits 'tx-failed-validation' when wallet client chain is not defined", async function () {
    const walletClientWithoutChain = {
      account: mockWalletClient.account,
    } as WalletClient;

    const { emitter, promise } = retryRequest(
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

    const { emitter, promise } = retryRequest(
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
    const { emitter, promise } = retryRequest(mockWalletClient, {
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
    const { emitter, promise } = retryRequest(mockWalletClient, {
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
    const { emitter, promise } = retryRequest(mockWalletClient, {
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

  it("deposit: quotes the remote share and sends only the shortfall over the stored fee", async function () {
    const receipt = { status: "success" } as TransactionReceipt;

    vi.mocked(writeContract).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt).mockResolvedValue(receipt);

    const { emitter, promise } = retryRequest(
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
    expect(getFailedRequest).toHaveBeenCalledExactlyOnceWith(mockWalletClient, {
      address: validParameters.address,
      requestId: validParameters.requestId,
    });
    expect(quoteDepositFulfillment).toHaveBeenCalledExactlyOnceWith(
      mockWalletClient,
      { address: validParameters.address, remoteShare },
    );
    expect(quoteRedeemFulfillment).not.toHaveBeenCalled();
    expect(getBalance).toHaveBeenCalledExactlyOnceWith(mockWalletClient, {
      address: account,
    });
    expect(writeContract).toHaveBeenCalledWith(
      mockWalletClient,
      expect.objectContaining({
        account: mockWalletClient.account,
        address: validParameters.address,
        args: [validParameters.requestId],
        functionName: "retry",
        value: 7n,
      }),
    );
  });

  it("instant redeem: quotes the token out and sends only the shortfall over the stored fee", async function () {
    vi.mocked(getFailedRequest).mockResolvedValue({
      ...failedRequest,
      msg: redeemMessage(true),
    });
    vi.mocked(writeContract).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt).mockResolvedValue({
      status: "success",
    } as TransactionReceipt);

    const { promise } = retryRequest(mockWalletClient, validParameters);

    await promise;

    expect(resolveIsInstant).toHaveBeenCalledExactlyOnceWith(mockWalletClient, {
      address: tokenIn,
      caller: redeemCaller,
    });
    expect(quoteRedeemFulfillment).toHaveBeenCalledExactlyOnceWith(
      mockWalletClient,
      { address: validParameters.address, remoteAsset: tokenOut },
    );
    expect(quoteDepositFulfillment).not.toHaveBeenCalled();
    expect(writeContract).toHaveBeenCalledWith(
      mockWalletClient,
      expect.objectContaining({ value: 7n }),
    );
  });

  it("instant redeem when the vault now has a cooldown: quotes the share the Agent sends back on cancel", async function () {
    vi.mocked(getFailedRequest).mockResolvedValue({
      ...failedRequest,
      msg: redeemMessage(true),
    });
    vi.mocked(resolveIsInstant).mockResolvedValue(false);
    vi.mocked(quoteDepositFulfillment).mockResolvedValue(12n);
    vi.mocked(writeContract).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt).mockResolvedValue({
      status: "success",
    } as TransactionReceipt);

    const { promise } = retryRequest(mockWalletClient, validParameters);

    await promise;

    expect(quoteDepositFulfillment).toHaveBeenCalledExactlyOnceWith(
      mockWalletClient,
      { address: validParameters.address, remoteShare: tokenIn },
    );
    expect(quoteRedeemFulfillment).not.toHaveBeenCalled();
    expect(writeContract).toHaveBeenCalledWith(
      mockWalletClient,
      expect.objectContaining({ value: 9n }),
    );
  });

  it("cooldown redeem when the vault now allows instant: quotes the share the Agent sends back on cancel", async function () {
    vi.mocked(getFailedRequest).mockResolvedValue({
      ...failedRequest,
      msg: redeemMessage(false),
    });
    vi.mocked(resolveIsInstant).mockResolvedValue(true);
    vi.mocked(quoteDepositFulfillment).mockResolvedValue(12n);
    vi.mocked(writeContract).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt).mockResolvedValue({
      status: "success",
    } as TransactionReceipt);

    const { promise } = retryRequest(mockWalletClient, validParameters);

    await promise;

    expect(quoteDepositFulfillment).toHaveBeenCalledExactlyOnceWith(
      mockWalletClient,
      { address: validParameters.address, remoteShare: tokenIn },
    );
    expect(quoteRedeemFulfillment).not.toHaveBeenCalled();
    expect(writeContract).toHaveBeenCalledWith(
      mockWalletClient,
      expect.objectContaining({ value: 9n }),
    );
  });

  it("emits 'tx-failed-validation' when the live instant state cannot be read", async function () {
    vi.mocked(getFailedRequest).mockResolvedValue({
      ...failedRequest,
      msg: redeemMessage(true),
    });
    vi.mocked(resolveIsInstant).mockRejectedValue(new Error("rpc error"));

    const { emitter, promise } = retryRequest(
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

  it("cooldown redeem: sends no value and quotes nothing, as the retry sends no tokens back", async function () {
    vi.mocked(getFailedRequest).mockResolvedValue({
      ...failedRequest,
      msg: redeemMessage(false),
    });
    vi.mocked(resolveIsInstant).mockResolvedValue(false);
    vi.mocked(writeContract).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt).mockResolvedValue({
      status: "success",
    } as TransactionReceipt);

    const { emitter, promise } = retryRequest(
      mockWalletClient,
      validParameters,
    );

    const onPreQuote = vi.fn();
    emitter.on("pre-quote", onPreQuote);

    await promise;

    expect(onPreQuote).not.toHaveBeenCalled();
    expect(quoteDepositFulfillment).not.toHaveBeenCalled();
    expect(quoteRedeemFulfillment).not.toHaveBeenCalled();
    expect(getBalance).not.toHaveBeenCalled();
    expect(writeContract).toHaveBeenCalledWith(
      mockWalletClient,
      expect.objectContaining({ value: 0n }),
    );
  });

  it("sends no value and skips the balance read when the stored fee covers the quote", async function () {
    vi.mocked(quoteDepositFulfillment).mockResolvedValue(3n);
    vi.mocked(writeContract).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt).mockResolvedValue({
      status: "success",
    } as TransactionReceipt);

    const { promise } = retryRequest(mockWalletClient, validParameters);

    await promise;

    expect(getBalance).not.toHaveBeenCalled();
    expect(writeContract).toHaveBeenCalledWith(
      mockWalletClient,
      expect.objectContaining({ value: 0n }),
    );
  });

  it("emits 'tx-failed-validation' when there is no failed request", async function () {
    vi.mocked(getFailedRequest).mockResolvedValue({
      ...failedRequest,
      tokenIn: zeroAddress,
    });

    const { emitter, promise } = retryRequest(
      mockWalletClient,
      validParameters,
    );

    const onFailedValidation = vi.fn();
    const onPreQuote = vi.fn();
    const onUnexpectedError = vi.fn();
    emitter.on("tx-failed-validation", onFailedValidation);
    emitter.on("pre-quote", onPreQuote);
    emitter.on("unexpected-error", onUnexpectedError);

    await promise;

    expect(onFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "request not found",
    );
    expect(onPreQuote).not.toHaveBeenCalled();
    expect(onUnexpectedError).not.toHaveBeenCalled();
    expect(writeContract).not.toHaveBeenCalled();
  });

  it("emits 'tx-failed-validation' when the request read fails", async function () {
    vi.mocked(getFailedRequest).mockRejectedValue(new Error("rpc error"));

    const { emitter, promise } = retryRequest(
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

  it("emits 'tx-failed-validation' when the stored message is not a deposit or redeem request", async function () {
    vi.mocked(getFailedRequest).mockResolvedValue({
      ...failedRequest,
      msg: encodePacked(["uint8", "uint256"], [3, 1n]),
    });

    const { emitter, promise } = retryRequest(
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
    vi.mocked(quoteDepositFulfillment).mockRejectedValue(error);

    const { emitter, promise } = retryRequest(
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

    const { emitter, promise } = retryRequest(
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

    const { emitter, promise } = retryRequest(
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

    const { emitter, promise } = retryRequest(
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

    const { emitter, promise } = retryRequest(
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

    const { promise } = retryRequest(mockWalletClient, validParameters);

    await promise;

    expect(writeContract).toHaveBeenCalledExactlyOnceWith(
      mockWalletClient,
      expect.objectContaining({ value: 7n }),
    );
  });
});
