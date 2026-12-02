import type { DexPool } from "@vetro-protocol/core";
import type { Client } from "viem";
import { expect, it, vi } from "vitest";

import { runQuery } from "../../src/graphql.ts";
import { getLiquidityUsdPrices } from "../../src/liquidity/oracle-usd-prices.ts";
import { mergeVenuePools } from "../../src/liquidity/pool-cache.ts";
import { fetchSushiSubgraphPools } from "../../src/liquidity/sushi-subgraph.ts";
import { getSushiPools } from "../../src/liquidity/sushi.ts";
import { findV3Pools } from "../../src/liquidity/v3-factory.ts";

vi.mock("../../src/graphql.ts", () => ({ runQuery: vi.fn() }));
vi.mock("../../src/liquidity/oracle-usd-prices.ts", () => ({
  getLiquidityUsdPrices: vi.fn(),
}));
vi.mock("../../src/liquidity/sushi-subgraph.ts", () => ({
  fetchSushiSubgraphPools: vi.fn(),
}));
vi.mock("../../src/liquidity/v3-factory.ts", () => ({
  findV3Pools: vi.fn(),
}));

it("does not start range swap reads when the Sushi pool data read fails", async function () {
  vi.mocked(findV3Pools).mockResolvedValue([]);
  vi.mocked(getLiquidityUsdPrices).mockResolvedValue({});
  vi.mocked(fetchSushiSubgraphPools).mockResolvedValue([]);
  vi.mocked(runQuery).mockImplementation(async function ({ query }) {
    if (query.includes("query V3Pool")) {
      throw new Error("Sushi pool data unavailable");
    }
    return { swaps: [] };
  });

  const result = await getSushiPools({
    client: {} as Client,
    nowSeconds: 1_000_000,
    portalApiUrl: "https://portal.example",
    subgraphApiKey: "test-key",
  });

  expect(result).toEqual({
    discoveredPools: [
      { address: "0x6C2bd2F9711f204E595D334c6B7B672851b7d699", chainId: 1 },
    ],
    pools: [],
  });
  expect(runQuery).toHaveBeenCalledTimes(1);
  expect(vi.mocked(runQuery).mock.calls[0][0].query).toContain("query V3Pool");
});

it("refreshes a pool-ratio-priced pool and keeps the unpriced pool during a portal outage", async function () {
  const pricedAddress = "0x1111111111111111111111111111111111111111";
  const unpricedAddress = "0x6C2bd2F9711f204E595D334c6B7B672851b7d699";
  const token0 = "0xCa83DDE9c22254f58e771bE5E157773212AcBAc3";
  const token1 = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
  const previousPool: DexPool = {
    address: unpricedAddress,
    apr: 1,
    chainId: 1,
    coins: [],
    dex: "sushi",
    rewards: [],
    tvlUsd: 50,
    volumeUsd24h: 2,
  };
  const previous = {
    pools: [
      previousPool,
      { ...previousPool, range: { lowerPrice: 0.96, upperPrice: 1.04 } },
    ],
    readAt: 999,
  };
  vi.mocked(findV3Pools).mockResolvedValue([
    { address: pricedAddress, fee: 500, token0, token1 },
  ]);
  vi.mocked(getLiquidityUsdPrices).mockRejectedValue(new Error("Portal down"));
  vi.mocked(fetchSushiSubgraphPools).mockResolvedValue([
    {
      feeTier: 500,
      id: pricedAddress,
      subgraphPrices: [undefined, 3],
      volumeToken0: 5,
    },
  ]);
  vi.mocked(runQuery).mockResolvedValue({
    v3Pool: {
      reserve0: "2000000000000000000",
      reserve1: "4000000000000000000",
      token0: { address: token0, decimals: 18 },
      token1: { address: token1, decimals: 18 },
      token1Price: 2,
    },
  });

  const read = await getSushiPools({
    client: {} as Client,
    nowSeconds: 1000,
    portalApiUrl: "https://portal.example",
    subgraphApiKey: "test-key",
  });

  expect(
    mergeVenuePools({ nowSeconds: 1000, previous: [previous], read }),
  ).toEqual([
    {
      pools: [
        {
          address: pricedAddress,
          apr: 22.8125,
          chainId: 1,
          coins: [
            { address: token0, amount: 2, usdPrice: 6 },
            { address: token1, amount: 4, usdPrice: 3 },
          ],
          dex: "sushi",
          range: undefined,
          rewards: [],
          tvlUsd: 24,
          volumeUsd24h: 30,
        },
      ],
      readAt: 1000,
    },
    previous,
  ]);
  expect(getLiquidityUsdPrices).toHaveBeenCalledOnce();
});
