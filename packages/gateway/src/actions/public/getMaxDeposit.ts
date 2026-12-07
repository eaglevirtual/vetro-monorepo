import { isAddressValid } from "@vetro-protocol/core";
import { type Address, type Client } from "viem";
import { readContract } from "viem/actions";

import { gatewayAbi } from "../../abi/gatewayAbi.ts";

export async function getMaxDeposit(
  client: Client,
  parameters: {
    address: Address;
    tokenIn: Address;
  },
) {
  if (!client) {
    throw new Error("Client is not defined");
  }

  if (!parameters) {
    throw new Error("Parameters are required");
  }

  if (!isAddressValid(parameters.address)) {
    throw new Error("Gateway is invalid");
  }

  if (!isAddressValid(parameters.tokenIn)) {
    throw new Error("Token is invalid");
  }

  const version = await readContract(client, {
    abi: gatewayAbi,
    address: parameters.address,
    functionName: "VERSION",
  });
  const versionMatch = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);

  if (!versionMatch) {
    throw new Error(`Gateway version is invalid: ${version}`);
  }

  if (Number(versionMatch[1]) < 2) {
    return undefined;
  }

  return readContract(client, {
    abi: gatewayAbi,
    address: parameters.address,
    args: [parameters.tokenIn],
    functionName: "maxDeposit",
  });
}
