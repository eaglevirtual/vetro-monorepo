import { getTokenConfig } from "@vetro-protocol/treasury/actions";
import {
  type Address,
  type TransactionReceipt,
  type WalletClient,
  zeroAddress,
  zeroHash,
} from "viem";
import { waitForTransactionReceipt, writeContract } from "viem/actions";
import { sepolia } from "viem/chains";
import { allowance, approve } from "viem-erc20/actions";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getMaxDeposit } from "../../src/actions/public/getMaxDeposit.ts";
import { getTreasury } from "../../src/actions/public/getTreasury.ts";
import { deposit } from "../../src/actions/wallet/deposit.ts";

vi.mock("@vetro-protocol/treasury/actions", () => ({
  getTokenConfig: vi.fn(),
}));

vi.mock("../../src/actions/public/getTreasury", () => ({
  getTreasury: vi.fn(),
}));

vi.mock("../../src/actions/public/getMaxDeposit", () => ({
  getMaxDeposit: vi.fn(),
}));

vi.mock("viem/actions", () => ({
  waitForTransactionReceipt: vi.fn(),
  writeContract: vi.fn(),
}));

vi.mock("viem-erc20/actions", () => ({
  allowance: vi.fn(),
  approve: vi.fn(),
}));

const mockWalletClient = {
  account: {
    address: "0x1111111111111111111111111111111111111111" as Address,
  },
  chain: sepolia,
} as unknown as WalletClient;

const mockGatewayAddress =
  "0x3333333333333333333333333333333333333333" as Address;

const mockTreasuryAddress =
  "0x4444444444444444444444444444444444444444" as Address;

const validParameters = {
  amountIn: BigInt(1000),
  gatewayAddress: mockGatewayAddress,
  minPeggedTokenOut: BigInt(900),
  receiver: "0x2222222222222222222222222222222222222222" as Address,
  tokenIn: "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd" as Address,
};

describe("deposit", function () {
  beforeEach(function () {
    vi.mocked(getTreasury).mockResolvedValue(mockTreasuryAddress);
    vi.mocked(getMaxDeposit).mockResolvedValue(validParameters.amountIn);
    vi.mocked(getTokenConfig).mockResolvedValue({
      decimals: 18,
      depositActive: true,
      oracle: zeroAddress,
      stalePeriod: 0n,
      vault: zeroAddress,
      withdrawActive: true,
    });
  });

  it("should emit 'deposit-failed-validation' if client is not defined", async function () {
    const { emitter, promise } = deposit(
      // @ts-expect-error - Testing invalid input
      undefined,
      validParameters,
    );

    const onDepositFailedValidation = vi.fn();
    const onSettled = vi.fn();

    emitter.on("deposit-failed-validation", onDepositFailedValidation);
    emitter.on("deposit-settled", onSettled);

    await promise;

    expect(onDepositFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "Client is not defined",
    );
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should emit 'deposit-failed-validation' if client.account is not defined", async function () {
    const clientWithoutAccount = {
      chain: sepolia,
    } as unknown as WalletClient;

    const { emitter, promise } = deposit(clientWithoutAccount, validParameters);

    const onDepositFailedValidation = vi.fn();
    const onSettled = vi.fn();

    emitter.on("deposit-failed-validation", onDepositFailedValidation);
    emitter.on("deposit-settled", onSettled);

    await promise;

    expect(onDepositFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "Client must have an account",
    );
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should emit 'deposit-failed-validation' when client chain is not defined", async function () {
    const clientWithoutChain = {
      account: mockWalletClient.account,
    } as WalletClient;

    const { emitter, promise } = deposit(clientWithoutChain, validParameters);

    const onDepositFailedValidation = vi.fn();
    const onSettled = vi.fn();

    emitter.on("deposit-failed-validation", onDepositFailedValidation);
    emitter.on("deposit-settled", onSettled);

    await promise;

    expect(onDepositFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "Chain is not defined on wallet client",
    );
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should emit 'deposit-failed-validation' if gateway address is not valid", async function () {
    const parameters = {
      ...validParameters,
      gatewayAddress: "invalid_gateway",
    };

    const { emitter, promise } = deposit(
      mockWalletClient,
      // @ts-expect-error - Testing invalid input
      parameters,
    );

    const onDepositFailedValidation = vi.fn();
    const onSettled = vi.fn();

    emitter.on("deposit-failed-validation", onDepositFailedValidation);
    emitter.on("deposit-settled", onSettled);

    await promise;

    expect(onDepositFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "Invalid gateway address",
    );
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should emit 'deposit-failed-validation' if gateway address is zero address", async function () {
    const parameters = {
      ...validParameters,
      gatewayAddress: zeroAddress,
    };

    const { emitter, promise } = deposit(mockWalletClient, parameters);

    const onDepositFailedValidation = vi.fn();
    const onSettled = vi.fn();

    emitter.on("deposit-failed-validation", onDepositFailedValidation);
    emitter.on("deposit-settled", onSettled);

    await promise;

    expect(onDepositFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "Gateway address cannot be zero address",
    );
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should emit 'deposit-failed-validation' if token address is not valid", async function () {
    const parameters = {
      ...validParameters,
      tokenIn: "invalid_token",
    };

    const { emitter, promise } = deposit(
      mockWalletClient,
      // @ts-expect-error - Testing invalid input
      parameters,
    );

    const onDepositFailedValidation = vi.fn();
    const onSettled = vi.fn();

    emitter.on("deposit-failed-validation", onDepositFailedValidation);
    emitter.on("deposit-settled", onSettled);

    await promise;

    expect(onDepositFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "Invalid token address",
    );
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should emit 'deposit-failed-validation' if token address is zero address", async function () {
    const parameters = {
      ...validParameters,
      tokenIn: zeroAddress,
    };

    const { emitter, promise } = deposit(mockWalletClient, parameters);

    const onDepositFailedValidation = vi.fn();
    const onSettled = vi.fn();

    emitter.on("deposit-failed-validation", onDepositFailedValidation);
    emitter.on("deposit-settled", onSettled);

    await promise;

    expect(onDepositFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "Token address cannot be zero address",
    );
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should emit 'deposit-failed-validation' if receiver address is not valid", async function () {
    const parameters = {
      ...validParameters,
      receiver: "invalid_receiver",
    };

    const { emitter, promise } = deposit(
      mockWalletClient,
      // @ts-expect-error - Testing invalid input
      parameters,
    );

    const onDepositFailedValidation = vi.fn();
    const onSettled = vi.fn();

    emitter.on("deposit-failed-validation", onDepositFailedValidation);
    emitter.on("deposit-settled", onSettled);

    await promise;

    expect(onDepositFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "Invalid receiver address",
    );
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should emit 'deposit-failed-validation' if receiver address is zero address", async function () {
    const parameters = {
      ...validParameters,
      receiver: zeroAddress,
    };

    const { emitter, promise } = deposit(mockWalletClient, parameters);

    const onDepositFailedValidation = vi.fn();
    const onSettled = vi.fn();

    emitter.on("deposit-failed-validation", onDepositFailedValidation);
    emitter.on("deposit-settled", onSettled);

    await promise;

    expect(onDepositFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "Receiver address cannot be zero address",
    );
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should emit 'deposit-failed-validation' if amountIn is not a bigint", async function () {
    const parameters = { ...validParameters, amountIn: 1000 };

    const { emitter, promise } = deposit(
      mockWalletClient,
      // @ts-expect-error - Testing invalid input
      parameters,
    );

    const onDepositFailedValidation = vi.fn();
    const onSettled = vi.fn();

    emitter.on("deposit-failed-validation", onDepositFailedValidation);
    emitter.on("deposit-settled", onSettled);

    await promise;

    expect(onDepositFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "Amount must be a bigint",
    );
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should emit 'deposit-failed-validation' if amountIn is zero", async function () {
    const parameters = { ...validParameters, amountIn: BigInt(0) };

    const { emitter, promise } = deposit(mockWalletClient, parameters);

    const onDepositFailedValidation = vi.fn();
    const onSettled = vi.fn();

    emitter.on("deposit-failed-validation", onDepositFailedValidation);
    emitter.on("deposit-settled", onSettled);

    await promise;

    expect(onDepositFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "Amount must be greater than 0",
    );
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should emit 'deposit-failed-validation' if amountIn is negative", async function () {
    const parameters = { ...validParameters, amountIn: BigInt(-1) };

    const { emitter, promise } = deposit(mockWalletClient, parameters);

    const onDepositFailedValidation = vi.fn();
    const onSettled = vi.fn();

    emitter.on("deposit-failed-validation", onDepositFailedValidation);
    emitter.on("deposit-settled", onSettled);

    await promise;

    expect(onDepositFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "Amount must be greater than 0",
    );
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should emit 'deposit-failed-validation' if minPeggedTokenOut is not a bigint", async function () {
    const parameters = { ...validParameters, minPeggedTokenOut: 900 };

    const { emitter, promise } = deposit(
      mockWalletClient,
      // @ts-expect-error - Testing invalid input
      parameters,
    );

    const onDepositFailedValidation = vi.fn();
    const onSettled = vi.fn();

    emitter.on("deposit-failed-validation", onDepositFailedValidation);
    emitter.on("deposit-settled", onSettled);

    await promise;

    expect(onDepositFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "Minimum output must be a bigint",
    );
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should emit 'deposit-failed-validation' if approveAmount is less than amountIn", async function () {
    const parameters = {
      ...validParameters,
      approveAmount: validParameters.amountIn - BigInt(1),
    };

    const { emitter, promise } = deposit(mockWalletClient, parameters);

    const onDepositFailedValidation = vi.fn();
    const onSettled = vi.fn();

    emitter.on("deposit-failed-validation", onDepositFailedValidation);
    emitter.on("deposit-settled", onSettled);

    await promise;

    expect(onDepositFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "Approve amount must be greater than or equal to amount",
    );
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should approve with approveAmount when provided and allowance is insufficient", async function () {
    const approvalReceipt = {
      status: "success",
    } as TransactionReceipt;
    const depositReceipt = {
      status: "success",
    } as TransactionReceipt;

    const approveAmount = validParameters.amountIn * BigInt(10);

    vi.mocked(allowance).mockResolvedValue(
      validParameters.amountIn - BigInt(1),
    );
    vi.mocked(approve).mockResolvedValue(zeroHash);
    vi.mocked(writeContract).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt)
      .mockResolvedValueOnce(approvalReceipt)
      .mockResolvedValueOnce(depositReceipt);

    const { emitter, promise } = deposit(mockWalletClient, {
      ...validParameters,
      approveAmount,
    });

    const onSettled = vi.fn();
    emitter.on("deposit-settled", onSettled);

    await promise;

    expect(approve).toHaveBeenCalledWith(
      mockWalletClient,
      expect.objectContaining({
        amount: approveAmount,
      }),
    );
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should emit 'deposit-failed-validation' if minPeggedTokenOut is negative", async function () {
    const parameters = { ...validParameters, minPeggedTokenOut: BigInt(-1) };

    const { emitter, promise } = deposit(mockWalletClient, parameters);

    const onDepositFailedValidation = vi.fn();
    const onSettled = vi.fn();

    emitter.on("deposit-failed-validation", onDepositFailedValidation);
    emitter.on("deposit-settled", onSettled);

    await promise;

    expect(onDepositFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "Minimum output cannot be negative",
    );
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should reject deposits when the Treasury token config disables deposits", async function () {
    vi.mocked(getTokenConfig).mockResolvedValueOnce({
      decimals: 18,
      depositActive: false,
      oracle: zeroAddress,
      stalePeriod: 0n,
      vault: zeroAddress,
      withdrawActive: true,
    });

    const { emitter, promise } = deposit(mockWalletClient, validParameters);
    const onDepositFailedValidation = vi.fn();

    emitter.on("deposit-failed-validation", onDepositFailedValidation);

    await promise;

    expect(onDepositFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "Deposits are not active for this token",
    );
    expect(getTreasury).toHaveBeenCalledExactlyOnceWith(mockWalletClient, {
      address: mockGatewayAddress,
    });
    expect(getTokenConfig).toHaveBeenCalledExactlyOnceWith(mockWalletClient, {
      address: mockTreasuryAddress,
      token: validParameters.tokenIn,
    });
    expect(getMaxDeposit).not.toHaveBeenCalled();
    expect(approve).not.toHaveBeenCalled();
    expect(writeContract).not.toHaveBeenCalled();
  });

  it("should reject deposits that exceed the token deposit cap", async function () {
    vi.mocked(getMaxDeposit).mockResolvedValueOnce(
      validParameters.amountIn - 1n,
    );

    const { emitter, promise } = deposit(mockWalletClient, validParameters);
    const onDepositFailedValidation = vi.fn();

    emitter.on("deposit-failed-validation", onDepositFailedValidation);

    await promise;

    expect(onDepositFailedValidation).toHaveBeenCalledExactlyOnceWith(
      "Amount exceeds the maximum deposit for this token",
    );
    expect(approve).not.toHaveBeenCalled();
    expect(writeContract).not.toHaveBeenCalled();
  });

  it("should allow a deposit equal to the maximum deposit", async function () {
    const receipt = { status: "success" } as TransactionReceipt;
    vi.mocked(getMaxDeposit).mockResolvedValueOnce(validParameters.amountIn);
    vi.mocked(allowance).mockResolvedValue(validParameters.amountIn);
    vi.mocked(writeContract).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt).mockResolvedValue(receipt);

    const { emitter, promise } = deposit(mockWalletClient, validParameters);
    const onDepositTransactionSucceeded = vi.fn();
    emitter.on("deposit-transaction-succeeded", onDepositTransactionSucceeded);

    await promise;

    expect(writeContract).toHaveBeenCalledOnce();
    expect(onDepositTransactionSucceeded).toHaveBeenCalledExactlyOnceWith(
      receipt,
    );
  });

  it("should emit 'unexpected-error' when reading the deposit cap fails", async function () {
    vi.mocked(getMaxDeposit).mockRejectedValueOnce(
      new Error("Failed to get deposit cap"),
    );

    const { emitter, promise } = deposit(mockWalletClient, validParameters);
    const onUnexpectedError = vi.fn();

    emitter.on("unexpected-error", onUnexpectedError);

    await promise;

    expect(onUnexpectedError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
    );
    expect(approve).not.toHaveBeenCalled();
    expect(writeContract).not.toHaveBeenCalled();
  });

  it("should emit 'unexpected-error' when getting the Treasury fails", async function () {
    vi.mocked(getTreasury).mockRejectedValue(
      new Error("Failed to get Treasury"),
    );

    const { emitter, promise } = deposit(mockWalletClient, validParameters);
    const onUnexpectedError = vi.fn();

    emitter.on("unexpected-error", onUnexpectedError);

    await promise;

    expect(onUnexpectedError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
    );
    expect(getTokenConfig).not.toHaveBeenCalled();
    expect(approve).not.toHaveBeenCalled();
    expect(writeContract).not.toHaveBeenCalled();
  });

  it("should emit 'unexpected-error' when getting the Treasury token config fails", async function () {
    vi.mocked(getTokenConfig).mockRejectedValue(
      new Error("Failed to get token config"),
    );

    const { emitter, promise } = deposit(mockWalletClient, validParameters);
    const onUnexpectedError = vi.fn();

    emitter.on("unexpected-error", onUnexpectedError);

    await promise;

    expect(onUnexpectedError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
    );
    expect(getTreasury).toHaveBeenCalledExactlyOnceWith(mockWalletClient, {
      address: mockGatewayAddress,
    });
    expect(approve).not.toHaveBeenCalled();
    expect(writeContract).not.toHaveBeenCalled();
  });

  it("should skip approval if allowance is sufficient and proceed to deposit", async function () {
    const receipt = {
      status: "success",
    } as TransactionReceipt;

    vi.mocked(allowance).mockResolvedValue(validParameters.amountIn);
    vi.mocked(writeContract).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt).mockResolvedValue(receipt);

    const { emitter, promise } = deposit(mockWalletClient, validParameters);

    const onPreApprove = vi.fn();
    const onPreDeposit = vi.fn();
    const onUserSignedDeposit = vi.fn();
    const onDepositTransactionSucceeded = vi.fn();
    const onSettled = vi.fn();

    emitter.on("pre-approve", onPreApprove);
    emitter.on("pre-deposit", onPreDeposit);
    emitter.on("user-signed-deposit", onUserSignedDeposit);
    emitter.on("deposit-transaction-succeeded", onDepositTransactionSucceeded);
    emitter.on("deposit-settled", onSettled);

    await promise;

    expect(onPreApprove).not.toHaveBeenCalled();
    expect(onPreDeposit).toHaveBeenCalledOnce();
    expect(onUserSignedDeposit).toHaveBeenCalledExactlyOnceWith(zeroHash);
    expect(onDepositTransactionSucceeded).toHaveBeenCalledExactlyOnceWith(
      receipt,
    );
    expect(approve).not.toHaveBeenCalled();
    expect(writeContract).toHaveBeenCalledOnce();
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should approve first if allowance is insufficient, then deposit", async function () {
    const approvalReceipt = {
      status: "success",
    } as TransactionReceipt;
    const depositReceipt = {
      status: "success",
    } as TransactionReceipt;

    vi.mocked(allowance).mockResolvedValue(
      validParameters.amountIn - BigInt(1),
    );
    vi.mocked(approve).mockResolvedValue(zeroHash);
    vi.mocked(writeContract).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt)
      .mockResolvedValueOnce(approvalReceipt)
      .mockResolvedValueOnce(depositReceipt);

    const { emitter, promise } = deposit(mockWalletClient, validParameters);

    const onPreApprove = vi.fn();
    const onUserSignedApproval = vi.fn();
    const onApproveTransactionSucceeded = vi.fn();
    const onPreDeposit = vi.fn();
    const onUserSignedDeposit = vi.fn();
    const onDepositTransactionSucceeded = vi.fn();
    const onSettled = vi.fn();

    emitter.on("pre-approve", onPreApprove);
    emitter.on("user-signed-approval", onUserSignedApproval);
    emitter.on("approve-transaction-succeeded", onApproveTransactionSucceeded);
    emitter.on("pre-deposit", onPreDeposit);
    emitter.on("user-signed-deposit", onUserSignedDeposit);
    emitter.on("deposit-transaction-succeeded", onDepositTransactionSucceeded);
    emitter.on("deposit-settled", onSettled);

    await promise;

    expect(onPreApprove).toHaveBeenCalledOnce();
    expect(onUserSignedApproval).toHaveBeenCalledExactlyOnceWith(zeroHash);
    expect(onApproveTransactionSucceeded).toHaveBeenCalledExactlyOnceWith(
      approvalReceipt,
    );
    expect(onPreDeposit).toHaveBeenCalledOnce();
    expect(onUserSignedDeposit).toHaveBeenCalledExactlyOnceWith(zeroHash);
    expect(onDepositTransactionSucceeded).toHaveBeenCalledExactlyOnceWith(
      depositReceipt,
    );
    expect(approve).toHaveBeenCalledOnce();
    expect(writeContract).toHaveBeenCalledOnce();
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should emit 'user-signing-approval-error' when approval signing fails", async function () {
    vi.mocked(allowance).mockResolvedValue(
      validParameters.amountIn - BigInt(1),
    );
    vi.mocked(approve).mockRejectedValue(new Error("Approval signing error"));

    const { emitter, promise } = deposit(mockWalletClient, validParameters);

    const onPreApprove = vi.fn();
    const onUserSigningApprovalError = vi.fn();
    const onSettled = vi.fn();

    emitter.on("pre-approve", onPreApprove);
    emitter.on("user-signing-approval-error", onUserSigningApprovalError);
    emitter.on("deposit-settled", onSettled);

    await promise;

    expect(onPreApprove).toHaveBeenCalledOnce();
    expect(onUserSigningApprovalError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
    );
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should emit 'approve-transaction-reverted' when approval transaction reverts", async function () {
    const approvalReceipt = {
      status: "reverted",
    } as TransactionReceipt;

    vi.mocked(allowance).mockResolvedValue(
      validParameters.amountIn - BigInt(1),
    );
    vi.mocked(approve).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt).mockResolvedValue(approvalReceipt);

    const { emitter, promise } = deposit(mockWalletClient, validParameters);

    const onPreApprove = vi.fn();
    const onUserSignedApproval = vi.fn();
    const onApproveTransactionReverted = vi.fn();
    const onApproveTransactionSucceeded = vi.fn();
    const onPreDeposit = vi.fn();
    const onSettled = vi.fn();

    emitter.on("pre-approve", onPreApprove);
    emitter.on("user-signed-approval", onUserSignedApproval);
    emitter.on("approve-transaction-reverted", onApproveTransactionReverted);
    emitter.on("approve-transaction-succeeded", onApproveTransactionSucceeded);
    emitter.on("pre-deposit", onPreDeposit);
    emitter.on("deposit-settled", onSettled);

    await promise;

    expect(onPreApprove).toHaveBeenCalledOnce();
    expect(onUserSignedApproval).toHaveBeenCalledExactlyOnceWith(zeroHash);
    expect(onApproveTransactionReverted).toHaveBeenCalledExactlyOnceWith(
      approvalReceipt,
    );
    expect(onApproveTransactionSucceeded).not.toHaveBeenCalled();
    expect(onPreDeposit).not.toHaveBeenCalled();
    expect(approve).toHaveBeenCalledOnce();
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should emit 'deposit-failed' when approval receipt fails", async function () {
    vi.mocked(allowance).mockResolvedValue(
      validParameters.amountIn - BigInt(1),
    );
    vi.mocked(approve).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt).mockRejectedValue(
      new Error("Receipt error"),
    );

    const { emitter, promise } = deposit(mockWalletClient, validParameters);

    const onPreApprove = vi.fn();
    const onUserSignedApproval = vi.fn();
    const onDepositFailed = vi.fn();
    const onSettled = vi.fn();

    emitter.on("pre-approve", onPreApprove);
    emitter.on("user-signed-approval", onUserSignedApproval);
    emitter.on("deposit-failed", onDepositFailed);
    emitter.on("deposit-settled", onSettled);

    await promise;

    expect(onPreApprove).toHaveBeenCalledOnce();
    expect(onUserSignedApproval).toHaveBeenCalledExactlyOnceWith(zeroHash);
    expect(onDepositFailed).toHaveBeenCalledExactlyOnceWith(expect.any(Error));
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should emit 'user-signing-deposit-error' when deposit signing fails", async function () {
    vi.mocked(allowance).mockResolvedValue(validParameters.amountIn);
    vi.mocked(writeContract).mockRejectedValue(
      new Error("Deposit signing error"),
    );

    const { emitter, promise } = deposit(mockWalletClient, validParameters);

    const onPreDeposit = vi.fn();
    const onUserSigningDepositError = vi.fn();
    const onSettled = vi.fn();

    emitter.on("pre-deposit", onPreDeposit);
    emitter.on("user-signing-deposit-error", onUserSigningDepositError);
    emitter.on("deposit-settled", onSettled);

    await promise;

    expect(onPreDeposit).toHaveBeenCalledOnce();
    expect(onUserSigningDepositError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
    );
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should emit 'deposit-failed' when deposit receipt fails", async function () {
    vi.mocked(allowance).mockResolvedValue(validParameters.amountIn);
    vi.mocked(writeContract).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt).mockRejectedValue(
      new Error("Receipt error"),
    );

    const { emitter, promise } = deposit(mockWalletClient, validParameters);

    const onPreDeposit = vi.fn();
    const onUserSignedDeposit = vi.fn();
    const onDepositFailed = vi.fn();
    const onSettled = vi.fn();

    emitter.on("pre-deposit", onPreDeposit);
    emitter.on("user-signed-deposit", onUserSignedDeposit);
    emitter.on("deposit-failed", onDepositFailed);
    emitter.on("deposit-settled", onSettled);

    await promise;

    expect(onPreDeposit).toHaveBeenCalledOnce();
    expect(onUserSignedDeposit).toHaveBeenCalledExactlyOnceWith(zeroHash);
    expect(onDepositFailed).toHaveBeenCalledExactlyOnceWith(expect.any(Error));
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should emit 'deposit-transaction-reverted' when deposit transaction reverts", async function () {
    const receipt = {
      status: "reverted",
    } as TransactionReceipt;

    vi.mocked(allowance).mockResolvedValue(validParameters.amountIn);
    vi.mocked(writeContract).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt).mockResolvedValue(receipt);

    const { emitter, promise } = deposit(mockWalletClient, validParameters);

    const onPreDeposit = vi.fn();
    const onUserSignedDeposit = vi.fn();
    const onDepositTransactionReverted = vi.fn();
    const onDepositTransactionSucceeded = vi.fn();
    const onSettled = vi.fn();

    emitter.on("pre-deposit", onPreDeposit);
    emitter.on("user-signed-deposit", onUserSignedDeposit);
    emitter.on("deposit-transaction-reverted", onDepositTransactionReverted);
    emitter.on("deposit-transaction-succeeded", onDepositTransactionSucceeded);
    emitter.on("deposit-settled", onSettled);

    await promise;

    expect(onPreDeposit).toHaveBeenCalledOnce();
    expect(onUserSignedDeposit).toHaveBeenCalledExactlyOnceWith(zeroHash);
    expect(onDepositTransactionReverted).toHaveBeenCalledExactlyOnceWith(
      receipt,
    );
    expect(onDepositTransactionSucceeded).not.toHaveBeenCalled();
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should emit 'unexpected-error' when allowance fails", async function () {
    vi.mocked(allowance).mockRejectedValue(
      new Error("Failed to get allowance"),
    );

    const { emitter, promise } = deposit(mockWalletClient, validParameters);

    const onUnexpectedError = vi.fn();
    const onSettled = vi.fn();

    emitter.on("unexpected-error", onUnexpectedError);
    emitter.on("deposit-settled", onSettled);

    await promise;

    expect(onUnexpectedError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
    );
    expect(onSettled).toHaveBeenCalledOnce();
  });
});
