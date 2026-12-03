import { EventEmitter } from "events";
import {
  type Address,
  type Hash,
  type TransactionReceipt,
  type WalletClient,
  zeroHash,
} from "viem";
import {
  readContract,
  waitForTransactionReceipt,
  writeContract,
} from "viem/actions";
import { sepolia } from "viem/chains";
import { allowance } from "viem-erc20/actions";
import { describe, expect, it, vi } from "vitest";

import { supplyCollateralAndBorrow } from "../../src/actions/wallet/supplyCollateralAndBorrow.ts";
import type {
  BorrowAssetsEvents,
  SupplyCollateralEvents,
} from "../../src/types.ts";

vi.mock("viem/actions", () => ({
  readContract: vi.fn(),
  waitForTransactionReceipt: vi.fn(),
  writeContract: vi.fn(),
}));

vi.mock("viem-erc20/actions", () => ({
  allowance: vi.fn(),
}));

const mockWalletClient = {
  account: {
    address: "0x1111111111111111111111111111111111111111" as Address,
  },
  chain: sepolia,
} as unknown as WalletClient;

const mockMarketParams = [
  "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  "0xcccccccccccccccccccccccccccccccccccccccc",
  "0xdddddddddddddddddddddddddddddddddddddd",
  BigInt(900000000000000000),
] as const;

const validParameters = {
  address: "0x3333333333333333333333333333333333333333" as Address,
  borrowAmount: BigInt(500),
  collateralAmount: BigInt(1000),
  marketId:
    "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef" as Hash,
  onBehalf: "0x1111111111111111111111111111111111111111" as Address,
  receiver: "0x2222222222222222222222222222222222222222" as Address,
};

describe("supplyCollateralAndBorrow", function () {
  it("should not borrow when the supply transaction fails", async function () {
    vi.mocked(readContract).mockResolvedValue(mockMarketParams);
    vi.mocked(allowance).mockResolvedValue(validParameters.collateralAmount);
    vi.mocked(writeContract).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt).mockRejectedValue(
      new Error("Supply failed"),
    );

    const { emitter, promise } = supplyCollateralAndBorrow(
      mockWalletClient,
      validParameters,
    );

    const onSupplyFailed = vi.fn();
    const onBorrowAssets = vi.fn();
    const onSettled = vi.fn();

    emitter.on("supply-collateral-failed", onSupplyFailed);
    emitter.on("pre-borrow-assets", onBorrowAssets);
    emitter.on("supply-collateral-and-borrow-settled", onSettled);

    await promise;

    expect(onSupplyFailed).toHaveBeenCalledExactlyOnceWith(expect.any(Error));
    expect(onBorrowAssets).not.toHaveBeenCalled();
    expect(writeContract).toHaveBeenCalledOnce();
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should not borrow when the supply transaction reverts", async function () {
    const receipt = {
      status: "reverted",
    } as TransactionReceipt;

    vi.mocked(readContract).mockResolvedValue(mockMarketParams);
    vi.mocked(allowance).mockResolvedValue(validParameters.collateralAmount);
    vi.mocked(writeContract).mockResolvedValue(zeroHash);
    vi.mocked(waitForTransactionReceipt).mockResolvedValue(receipt);

    const { emitter, promise } = supplyCollateralAndBorrow(
      mockWalletClient,
      validParameters,
    );

    const onSupplyReverted = vi.fn();
    const onBorrowAssets = vi.fn();
    const onSettled = vi.fn();

    emitter.on("supply-collateral-transaction-reverted", onSupplyReverted);
    emitter.on("pre-borrow-assets", onBorrowAssets);
    emitter.on("supply-collateral-and-borrow-settled", onSettled);

    await promise;

    expect(onSupplyReverted).toHaveBeenCalledExactlyOnceWith(receipt);
    expect(onBorrowAssets).not.toHaveBeenCalled();
    expect(writeContract).toHaveBeenCalledOnce();
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should borrow the requested amount to the receiver after supply succeeds", async function () {
    const supplyReceipt = {
      status: "success",
    } as TransactionReceipt;
    const borrowReceipt = {
      status: "success",
    } as TransactionReceipt;

    vi.mocked(readContract).mockResolvedValue(mockMarketParams);
    vi.mocked(allowance).mockResolvedValue(validParameters.collateralAmount);
    vi.mocked(writeContract)
      .mockResolvedValueOnce(zeroHash)
      .mockResolvedValueOnce(
        "0x1111111111111111111111111111111111111111111111111111111111111111",
      );
    vi.mocked(waitForTransactionReceipt)
      .mockResolvedValueOnce(supplyReceipt)
      .mockResolvedValueOnce(borrowReceipt);

    const { emitter, promise } = supplyCollateralAndBorrow(
      mockWalletClient,
      validParameters,
    );

    const onSupplySucceeded = vi.fn();
    const onBorrowSucceeded = vi.fn();
    const onSettled = vi.fn();
    const onSupplySettled = vi.fn();
    const onBorrowSettled = vi.fn();

    emitter.on("supply-collateral-transaction-succeeded", onSupplySucceeded);
    emitter.on("borrow-assets-transaction-succeeded", onBorrowSucceeded);
    emitter.on("supply-collateral-and-borrow-settled", onSettled);
    (emitter as unknown as EventEmitter<SupplyCollateralEvents>).on(
      "supply-collateral-settled",
      onSupplySettled,
    );
    (emitter as unknown as EventEmitter<BorrowAssetsEvents>).on(
      "borrow-assets-settled",
      onBorrowSettled,
    );

    await promise;

    expect(onSupplySucceeded).toHaveBeenCalledExactlyOnceWith(supplyReceipt);
    expect(onBorrowSucceeded).toHaveBeenCalledExactlyOnceWith(borrowReceipt);
    expect(writeContract).toHaveBeenCalledTimes(2);
    expect(writeContract).toHaveBeenNthCalledWith(
      2,
      mockWalletClient,
      expect.objectContaining({
        args: [
          {
            collateralToken: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            irm: "0xdddddddddddddddddddddddddddddddddddddd",
            lltv: BigInt(900000000000000000),
            loanToken: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            oracle: "0xcccccccccccccccccccccccccccccccccccccccc",
          },
          validParameters.borrowAmount,
          0n,
          validParameters.onBehalf,
          validParameters.receiver,
        ],
      }),
    );
    expect(onSettled).toHaveBeenCalledOnce();
    expect(onSupplySettled).not.toHaveBeenCalled();
    expect(onBorrowSettled).not.toHaveBeenCalled();
  });

  it("should emit the borrow signing error when borrow fails", async function () {
    const supplyReceipt = {
      status: "success",
    } as TransactionReceipt;

    vi.mocked(readContract).mockResolvedValue(mockMarketParams);
    vi.mocked(allowance).mockResolvedValue(validParameters.collateralAmount);
    vi.mocked(writeContract)
      .mockResolvedValueOnce(zeroHash)
      .mockRejectedValueOnce(new Error("Borrow signing failed"));
    vi.mocked(waitForTransactionReceipt).mockResolvedValueOnce(supplyReceipt);

    const { emitter, promise } = supplyCollateralAndBorrow(
      mockWalletClient,
      validParameters,
    );

    const onBorrowSigningError = vi.fn();
    const onSettled = vi.fn();

    emitter.on("user-signing-borrow-assets-error", onBorrowSigningError);
    emitter.on("supply-collateral-and-borrow-settled", onSettled);

    await promise;

    expect(onBorrowSigningError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
    );
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("should emit unexpected-error and settle once when a core throws", async function () {
    vi.mocked(readContract).mockRejectedValue(
      new Error("Failed to read contract"),
    );

    const { emitter, promise } = supplyCollateralAndBorrow(
      mockWalletClient,
      validParameters,
    );

    const onUnexpectedError = vi.fn();
    const onCombinedSettled = vi.fn();
    const onSupplySettled = vi.fn();
    const onBorrowSettled = vi.fn();

    emitter.on("unexpected-error", onUnexpectedError);
    emitter.on("supply-collateral-and-borrow-settled", onCombinedSettled);
    (emitter as unknown as EventEmitter<SupplyCollateralEvents>).on(
      "supply-collateral-settled",
      onSupplySettled,
    );
    (emitter as unknown as EventEmitter<BorrowAssetsEvents>).on(
      "borrow-assets-settled",
      onBorrowSettled,
    );

    await promise;

    expect(onUnexpectedError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
    );
    expect(onCombinedSettled).toHaveBeenCalledOnce();
    expect(onSupplySettled).not.toHaveBeenCalled();
    expect(onBorrowSettled).not.toHaveBeenCalled();
  });
});
