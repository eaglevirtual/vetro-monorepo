import { type Address, encodePacked, getAddress } from "viem";
import { describe, expect, it } from "vitest";

import {
  decodeRequestMessage,
  resolveApprovalAmount,
  resolveTopUp,
} from "../src/utils.ts";

const caller = "0x1111111111111111111111111111111111111111" as Address;
const operator = "0x2222222222222222222222222222222222222222" as Address;
const token = "0x00000000000000000000000000000000000000ab" as Address;
const checksummedToken = getAddress(token);

describe("resolveTopUp", function () {
  it("sends the shortfall between the quote and the stored fee", function () {
    expect(resolveTopUp({ quote: 10n, storedFee: 3n })).toBe(7n);
  });

  it("sends nothing when the stored fee equals the quote", function () {
    expect(resolveTopUp({ quote: 10n, storedFee: 10n })).toBe(0n);
  });

  it("sends nothing when the stored fee exceeds the quote", function () {
    expect(resolveTopUp({ quote: 3n, storedFee: 10n })).toBe(0n);
  });
});

describe("decodeRequestMessage", function () {
  it("reads the remote share from a deposit request", function () {
    const message = encodePacked(
      ["uint8", "uint256", "address", "address", "address", "uint256"],
      [1, 7n, caller, operator, token, 5n],
    );

    expect(decodeRequestMessage(message)).toEqual({
      caller,
      kind: "deposit",
      operator,
      remoteShare: checksummedToken,
    });
  });

  it.each([true, false])(
    "reads the token out and isInstant=%s from a redeem request",
    function (isInstant) {
      const message = encodePacked(
        [
          "uint8",
          "uint256",
          "address",
          "address",
          "address",
          "uint256",
          "bool",
        ],
        [2, 7n, caller, operator, token, 5n, isInstant],
      );

      expect(decodeRequestMessage(message)).toEqual({
        caller,
        isInstant,
        kind: "redeem",
        operator,
        tokenOut: checksummedToken,
      });
    },
  );

  it("rejects a redeem request without the isInstant byte", function () {
    const message = encodePacked(
      ["uint8", "uint256", "address", "address", "address", "uint256"],
      [2, 7n, caller, operator, token, 5n],
    );

    expect(() => decodeRequestMessage(message)).toThrow(
      "unsupported request message",
    );
  });

  it("rejects a fulfillment message", function () {
    const message = encodePacked(
      ["uint8", "uint256", "address", "address", "address", "uint256", "bool"],
      [3, 7n, caller, operator, token, 5n, true],
    );

    expect(() => decodeRequestMessage(message)).toThrow(
      "unsupported request message",
    );
  });
});

describe("resolveApprovalAmount", function () {
  it("falls back to the required amount when no approval amount is given", function () {
    expect(
      resolveApprovalAmount({
        approvalAmount: undefined,
        required: 100n,
      }),
    ).toBe(100n);
  });

  it("honours a larger approval amount", function () {
    expect(
      resolveApprovalAmount({
        approvalAmount: 1000n,
        required: 100n,
      }),
    ).toBe(1000n);
  });

  it("rejects an approval amount below what the transaction pulls", function () {
    expect(() =>
      resolveApprovalAmount({
        approvalAmount: 99n,
        required: 100n,
      }),
    ).toThrow("approval amount 99 is below the required 100");
  });

  it("accepts an approval amount equal to the required one", function () {
    expect(
      resolveApprovalAmount({
        approvalAmount: 100n,
        required: 100n,
      }),
    ).toBe(100n);
  });

  it("rejects a zero approval amount when something is required", function () {
    expect(() =>
      resolveApprovalAmount({
        approvalAmount: 0n,
        required: 100n,
      }),
    ).toThrow("approval amount 0 is below the required 100");
  });
});
