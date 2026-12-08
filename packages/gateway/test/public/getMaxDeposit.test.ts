import { type Address, type Client, zeroAddress } from "viem";
import { readContract } from "viem/actions";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getMaxDeposit } from "../../src/actions/public/getMaxDeposit.ts";

vi.mock("viem/actions", () => ({
  readContract: vi.fn(),
}));

const validParameters = {
  address: "0x1234567890123456789012345678901234567890" as Address,
  tokenIn: "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd" as Address,
};

// @ts-expect-error - We only create an empty client for testing purposes
const client: Client = {};

describe("getMaxDeposit", function () {
  beforeEach(function () {
    vi.mocked(readContract).mockReset();
  });

  it("rejects a missing client", async function () {
    await expect(
      // @ts-expect-error - Testing invalid input
      getMaxDeposit(undefined, validParameters),
    ).rejects.toThrow("Client is not defined");
    expect(readContract).not.toHaveBeenCalled();
  });

  it("rejects missing parameters", async function () {
    // @ts-expect-error - Testing invalid input
    await expect(getMaxDeposit(client, undefined)).rejects.toThrow(
      "Parameters are required",
    );
    expect(readContract).not.toHaveBeenCalled();
  });

  it("rejects a malformed gateway address", async function () {
    const parameters = { ...validParameters, address: "invalid_address" };

    // @ts-expect-error - Testing invalid input
    await expect(getMaxDeposit(client, parameters)).rejects.toThrow(
      "Gateway is invalid",
    );
    expect(readContract).not.toHaveBeenCalled();
  });

  it("rejects a missing gateway address", async function () {
    const parameters = { tokenIn: validParameters.tokenIn };

    // @ts-expect-error - Testing invalid input
    await expect(getMaxDeposit(client, parameters)).rejects.toThrow(
      "Gateway is invalid",
    );
    expect(readContract).not.toHaveBeenCalled();
  });

  it("rejects a malformed token address", async function () {
    const parameters = { ...validParameters, tokenIn: "invalid_token" };

    // @ts-expect-error - Testing invalid input
    await expect(getMaxDeposit(client, parameters)).rejects.toThrow(
      "Token is invalid",
    );
    expect(readContract).not.toHaveBeenCalled();
  });

  it("rejects a missing token address", async function () {
    const parameters = { address: validParameters.address };

    // @ts-expect-error - Testing invalid input
    await expect(getMaxDeposit(client, parameters)).rejects.toThrow(
      "Token is invalid",
    );
    expect(readContract).not.toHaveBeenCalled();
  });

  it("reads maxDeposit from the gateway", async function () {
    vi.mocked(readContract).mockResolvedValueOnce(123n);

    await expect(getMaxDeposit(client, validParameters)).resolves.toBe(123n);

    expect(readContract).toHaveBeenCalledExactlyOnceWith(client, {
      abi: expect.anything(),
      address: validParameters.address,
      args: [validParameters.tokenIn],
      functionName: "maxDeposit",
    });
  });

  it("rejects if reading maxDeposit fails", async function () {
    vi.mocked(readContract).mockRejectedValueOnce(new Error("RPC failed"));

    await expect(getMaxDeposit(client, validParameters)).rejects.toThrow(
      "RPC failed",
    );
    expect(readContract).toHaveBeenCalledTimes(1);
  });

  it("rejects an invalid gateway address", async function () {
    await expect(
      getMaxDeposit(client, { ...validParameters, address: zeroAddress }),
    ).rejects.toThrow("Gateway is invalid");
    expect(readContract).not.toHaveBeenCalled();
  });

  it("rejects an invalid token address", async function () {
    await expect(
      getMaxDeposit(client, { ...validParameters, tokenIn: zeroAddress }),
    ).rejects.toThrow("Token is invalid");
    expect(readContract).not.toHaveBeenCalled();
  });
});
