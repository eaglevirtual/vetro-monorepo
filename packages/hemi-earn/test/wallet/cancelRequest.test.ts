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
  readContract,
  waitForTransactionReceipt,
  writeContract,
} from "viem/actions";
import { mainnet } from "viem/chains";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getFailedRequest } from "../../src/actions/public/getFailedRequest.ts";
import { getUnstakeRequest } from "../../src/actions/public/getUnstakeRequest.ts";
import { quoteDepositFulfillment } from "../../src/actions/public/quoteDepositFulfillment.ts";
import { quoteRedeemFulfillment } from "../../src/actions/public/quoteRedeemFulfillment.ts";
import { cancelRequest } from "../../src/actions/wallet/cancelRequest.ts";

vi.mock("viem/actions", () => ({
  getBalance: vi.fn(),
  readContract: vi.fn(),
  waitForTransactionReceipt: vi.fn(),
  writeContract: vi.fn(),
}));

vi.mock("../../src/actions/public/getFailedRequest.ts", () => ({
  getFailedRequest: vi.fn(),
}));

vi.mock("../../src/actions/public/getUnstakeRequest.ts", () => ({
  getUnstakeRequest: vi.fn(),
}));

vi.mock("../../src/actions/public/quoteDepositFulfillment.ts", () => ({
  quoteDepositFulfillment: vi.fn(),
}));

vi.mock("../../src/actions/public/quoteRedeemFulfillment.ts", () => ({
  quoteRedeemFulfillment: vi.fn(),
}));

const account = "0x1111111111111111111111111111111111111111" as Address;
const tokenIn = "0x2222222222222222222222222222222222222222" as Address;
const share = "0x3333333333333333333333333333333333333333" as Address;
const otherOperator = "0x6666666666666666666666666666666666666666" as Address;

const mockWalletClient = {
  account: { address: account },
  chain: mainnet,
} as unknown as WalletClient;

const validParameters = {
  address: "0x000000000000000000000000000000000000dEaD" as Address,
  requestId: 1n,
};

// Packed like the Agent's CrossChainMessages.encodeDepositRequest; the operator sits at bytes 53-73.
const requestMessage = (operator: Address) =>
  encodePacked(
    ["uint8", "uint256", "address", "address", "address", "uint256"],
    [1, 1n, otherOperator, operator, share, 5n],
  );

const failedRequest = {
  amountIn: 100n,
  msg: requestMessage(account),
  nativeFee: 3n,
  tokenIn,
};

const noFailedRequest = { ...failedRequest, tokenIn: zeroAddress };

const unstakeRequest = {
  amountOutMin: 0n,
  asset: tokenIn,
  claimableAt: 0n,
  nativeFee: 4n,
  operator: account,
  share,
  shares: 100n,
  unstakingRequestId: 1n,
};

const noUnstakeRequest = { ...unstakeRequest, share: zeroAddress };

describe("cancelRequest", function () {
  beforeEach(function () {
    vi.mocked(getBalance).mockResolvedValue(1000n);
    vi.mocked(getFailedRequest).mockResolvedValue(failedRequest);
    vi.mocked(getUnstakeRequest).mockResolvedValue(noUnstakeRequest);
    vi.mocked(quoteDepositFulfillment).mockResolvedValue(10n);
    vi.mocked(quoteRedeemFulfillment).mockResolvedValue(10n);
    vi.mocked(readContract).mockResolvedValue(false);
  });

  it("emits 'tx-failed-validation' when wallet client chain is not defined", async function () {
    const walletClientWithoutChain = {
      account: mockWalletClient.account,
    } as WalletClient;

    const { emitter, promise } = cancelRequest(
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

    const { emitter, promise } = cancelRequest(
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
    const { emitter, promise } = cancelRequest(mockWalletClient, {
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
    const { emitter, promise } = cancelRequest(mockWalletClient, {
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
    const { emitter, promise } = cancelRequest(mockWalletClient, {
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

  it("happy path: quotes the failed request's token and sends only the shortfall over the stored fee", async function () {
    const receipt = { status: "success" } as TransactionReceipt;

    vi.mocked(writeContract).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt).mockResolvedValue(receipt);

    const { emitter, promise } = cancelRequest(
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
    expect(quoteRedeemFulfillment).toHaveBeenCalledExactlyOnceWith(
      mockWalletClient,
      { address: validParameters.address, remoteAsset: tokenIn },
    );
    expect(quoteDepositFulfillment).not.toHaveBeenCalled();
    expect(getBalance).toHaveBeenCalledExactlyOnceWith(mockWalletClient, {
      address: account,
    });
    expect(writeContract).toHaveBeenCalledWith(
      mockWalletClient,
      expect.objectContaining({
        account: mockWalletClient.account,
        address: validParameters.address,
        args: [validParameters.requestId],
        functionName: "cancel",
        value: 7n,
      }),
    );
  });

  it("quotes the unstaked share and uses the unstake request's fee when the request is in cooldown", async function () {
    vi.mocked(getFailedRequest).mockResolvedValue(noFailedRequest);
    vi.mocked(getUnstakeRequest).mockResolvedValue(unstakeRequest);
    vi.mocked(writeContract).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt).mockResolvedValue({
      status: "success",
    } as TransactionReceipt);

    const { promise } = cancelRequest(mockWalletClient, validParameters);

    await promise;

    expect(getUnstakeRequest).toHaveBeenCalledExactlyOnceWith(
      mockWalletClient,
      {
        address: validParameters.address,
        requestId: validParameters.requestId,
      },
    );
    expect(quoteDepositFulfillment).toHaveBeenCalledExactlyOnceWith(
      mockWalletClient,
      { address: validParameters.address, remoteShare: share },
    );
    expect(quoteRedeemFulfillment).not.toHaveBeenCalled();
    expect(writeContract).toHaveBeenCalledWith(
      mockWalletClient,
      expect.objectContaining({ value: 6n }),
    );
  });

  it("sends no value and skips the balance read when the stored fee covers the quote", async function () {
    vi.mocked(quoteRedeemFulfillment).mockResolvedValue(3n);
    vi.mocked(writeContract).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt).mockResolvedValue({
      status: "success",
    } as TransactionReceipt);

    const { promise } = cancelRequest(mockWalletClient, validParameters);

    await promise;

    expect(getBalance).not.toHaveBeenCalled();
    expect(writeContract).toHaveBeenCalledWith(
      mockWalletClient,
      expect.objectContaining({ value: 0n }),
    );
  });

  it("emits 'tx-failed-validation' when neither a failed nor an unstake request exists", async function () {
    vi.mocked(getFailedRequest).mockResolvedValue(noFailedRequest);

    const { emitter, promise } = cancelRequest(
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

    const { emitter, promise } = cancelRequest(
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

  it("emits 'tx-failed-validation' when the caller is neither the failed request's operator nor a keeper", async function () {
    vi.mocked(getFailedRequest).mockResolvedValue({
      ...failedRequest,
      msg: requestMessage(otherOperator),
    });
    vi.mocked(readContract).mockResolvedValue(false);

    const { emitter, promise } = cancelRequest(
      mockWalletClient,
      validParameters,
    );

    const onFailedValidation = vi.fn();
    emitter.on("tx-failed-validation", onFailedValidation);
    const onPreQuote = vi.fn();
    emitter.on("pre-quote", onPreQuote);

    await promise;

    expect(readContract).toHaveBeenCalledExactlyOnceWith(
      mockWalletClient,
      expect.objectContaining({
        address: validParameters.address,
        args: [account],
        functionName: "isKeeper",
      }),
    );
    expect(onFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "caller is not the request operator or a keeper",
    );
    expect(onPreQuote).not.toHaveBeenCalled();
    expect(writeContract).not.toHaveBeenCalled();
  });

  it("emits 'tx-failed-validation' when the caller is not the unstake request's operator or a keeper", async function () {
    vi.mocked(getFailedRequest).mockResolvedValue(noFailedRequest);
    vi.mocked(getUnstakeRequest).mockResolvedValue({
      ...unstakeRequest,
      operator: otherOperator,
    });
    vi.mocked(readContract).mockResolvedValue(false);

    const { emitter, promise } = cancelRequest(
      mockWalletClient,
      validParameters,
    );

    const onFailedValidation = vi.fn();
    emitter.on("tx-failed-validation", onFailedValidation);

    await promise;

    expect(onFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "caller is not the request operator or a keeper",
    );
    expect(writeContract).not.toHaveBeenCalled();
  });

  it("sends the request when the caller is a keeper but not the operator", async function () {
    vi.mocked(getFailedRequest).mockResolvedValue({
      ...failedRequest,
      msg: requestMessage(otherOperator),
    });
    vi.mocked(readContract).mockResolvedValue(true);
    vi.mocked(writeContract).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt).mockResolvedValue({
      status: "success",
    } as TransactionReceipt);

    const { promise } = cancelRequest(mockWalletClient, validParameters);

    await promise;

    expect(writeContract).toHaveBeenCalledOnce();
  });

  it("does not look up keepers when the caller is the operator", async function () {
    vi.mocked(writeContract).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt).mockResolvedValue({
      status: "success",
    } as TransactionReceipt);

    const { promise } = cancelRequest(mockWalletClient, validParameters);

    await promise;

    expect(readContract).not.toHaveBeenCalled();
    expect(writeContract).toHaveBeenCalledOnce();
  });

  it("emits 'tx-failed-validation' when the keeper lookup fails", async function () {
    vi.mocked(getFailedRequest).mockResolvedValue({
      ...failedRequest,
      msg: requestMessage(otherOperator),
    });
    vi.mocked(readContract).mockRejectedValue(new Error("rpc error"));

    const { emitter, promise } = cancelRequest(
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

    const { emitter, promise } = cancelRequest(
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

    const { emitter, promise } = cancelRequest(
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

    const { emitter, promise } = cancelRequest(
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

    const { emitter, promise } = cancelRequest(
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

    const { emitter, promise } = cancelRequest(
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

    const { promise } = cancelRequest(mockWalletClient, validParameters);

    await promise;

    expect(writeContract).toHaveBeenCalledExactlyOnceWith(
      mockWalletClient,
      expect.objectContaining({ value: 7n }),
    );
  });
});
