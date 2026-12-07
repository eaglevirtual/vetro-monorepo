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

  it("throws if the gateway version is invalid", async function () {
    vi.mocked(readContract).mockResolvedValueOnce("invalid");

    await expect(getMaxDeposit(client, validParameters)).rejects.toThrow(
      "Gateway version is invalid: invalid",
    );
  });

  it("returns undefined without reading the cap on gateway versions before 2.0.0", async function () {
    vi.mocked(readContract).mockResolvedValueOnce("1.9.9");

    await expect(
      getMaxDeposit(client, validParameters),
    ).resolves.toBeUndefined();

    expect(readContract).toHaveBeenCalledExactlyOnceWith(client, {
      abi: expect.anything(),
      address: validParameters.address,
      functionName: "VERSION",
    });
  });

  it("reads maxDeposit on gateway version 2.0.0 and later", async function () {
    vi.mocked(readContract)
      .mockResolvedValueOnce("2.0.0")
      .mockResolvedValueOnce(123n);

    await expect(getMaxDeposit(client, validParameters)).resolves.toBe(123n);

    expect(readContract).toHaveBeenNthCalledWith(2, client, {
      abi: expect.anything(),
      address: validParameters.address,
      args: [validParameters.tokenIn],
      functionName: "maxDeposit",
    });
  });

  it("rejects if reading VERSION fails", async function () {
    vi.mocked(readContract).mockRejectedValueOnce(new Error("RPC failed"));

    await expect(getMaxDeposit(client, validParameters)).rejects.toThrow(
      "RPC failed",
    );
    expect(readContract).toHaveBeenCalledTimes(1);
  });

  it("rejects if reading maxDeposit fails", async function () {
    vi.mocked(readContract)
      .mockResolvedValueOnce("2.0.0")
      .mockRejectedValueOnce(new Error("RPC failed"));

    await expect(getMaxDeposit(client, validParameters)).rejects.toThrow(
      "RPC failed",
    );
    expect(readContract).toHaveBeenCalledTimes(2);
  });

  it("rejects an invalid gateway address", async function () {
    await expect(
      getMaxDeposit(client, { ...validParameters, address: zeroAddress }),
    ).rejects.toThrow("Gateway is invalid");
  });

  it("rejects an invalid token address", async function () {
    await expect(
      getMaxDeposit(client, { ...validParameters, tokenIn: zeroAddress }),
    ).rejects.toThrow("Token is invalid");
    expect(readContract).not.toHaveBeenCalled();
  });
});
