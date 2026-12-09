import { useQuery } from "@tanstack/react-query";
import type { Address, Client } from "viem";
import { readContract } from "viem/actions";
import { useAccount } from "wagmi";

import { useEthereumClient } from "./useEthereumClient";

// The sanctions oracle is a contract deployed on Ethereum mainnet.
// Note: Chainalysis stopped updating this contract in March 2026.
// See fetchIsSanctionedViaApi below (or swap to another maintained
// isSanctioned(address) contract) for post-March 2026 coverage.
const sanctionsOracleAddress =
  "0x40C57923924B5c5c5455c48D93317139ADDaC8fb" as const;

const sanctionsOracleAbi = [
  {
    inputs: [{ name: "addr", type: "address" }],
    name: "isSanctioned",
    outputs: [{ name: "", type: "bool" }],
    stateMutability: "view",
    type: "function",
  },
] as const;

const fetchIsSanctioned = ({
  address,
  client,
}: {
  address: Address;
  client: Client;
}) =>
  readContract(client, {
    abi: sanctionsOracleAbi,
    address: sanctionsOracleAddress,
    args: [address],
    functionName: "isSanctioned",
  });

export const useIsSanctioned = function () {
  const { address } = useAccount();
  const client = useEthereumClient();

  // Fail-open: RPC errors resolve as unrestricted so the app remains usable. It
  // seems likely that RPC errors will also prevent any use of the app so this
  // is a reasonable tradeoff.
  const { data: isSanctioned = false } = useQuery({
    enabled: !!address && !!client,
    queryFn: () => fetchIsSanctioned({ address: address!, client: client! }),
    // The oracle lives on mainnet and the result is chain-agnostic, so
    // address alone is a sufficient cache key.
    queryKey: ["is-sanctioned", address],
    retry: false,
    // Sanction status changes very infrequently; avoid unnecessary mainnet RPC
    // calls on remounts and window refocus.
    staleTime: 1000 * 60 * 60,
  });

  return isSanctioned;
};

const defaultSanctionsApiUrl = "https://eaglevirtual.com";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// Opt-in keyless browser check (OpenAPI 2.0.0, wildcard CORS, 10 official lists).
// If enabled in useIsSanctioned, allow the origin in web/src/index.ts connect-src.
export const fetchIsSanctionedViaApi = async function ({
  address,
  baseUrl = defaultSanctionsApiUrl,
  signal,
}: {
  address: Address;
  baseUrl?: string;
  signal?: AbortSignal;
}): Promise<boolean> {
  const origin = baseUrl.replace(/\/+$/, "");
  const encoded = encodeURIComponent(address);
  const url = `${origin}/v1/check/${encoded}?only=sanctions`;
  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(`Sanctions API responded with HTTP ${response.status}`);
  }
  const payload: unknown = await response.json();
  if (!isRecord(payload) || !isRecord(payload.sanctions)) {
    throw new Error("Unexpected sanctions API response");
  }
  const { complete, status } = payload.sanctions;
  if (complete !== true) {
    throw new Error("Sanctions API response incomplete");
  }
  if (status === "SANCTIONED") {
    return true;
  }
  if (status === "NONE" || status === "UNSANCTIONED") {
    return false;
  }
  throw new Error("Unexpected sanctions status");
};
