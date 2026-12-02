import type { DexPool } from "@vetro-protocol/core";
import type { Client } from "viem";
import { readContract } from "viem/actions";
import { balanceOf, decimals } from "viem-erc20/actions";
import { expect, it, vi } from "vitest";

import { getLiquidityUsdPrices } from "../../src/liquidity/oracle-usd-prices.ts";
import { mergeVenuePools } from "../../src/liquidity/pool-cache.ts";
import { getUniswapPools } from "../../src/liquidity/uniswap.ts";
import { findV3Pools } from "../../src/liquidity/v3-factory.ts";
import { fetchV3SubgraphPools } from "../../src/liquidity/v3-subgraph.ts";

vi.mock("viem/actions", () => ({ readContract: vi.fn() }));
vi.mock("viem-erc20/actions", () => ({
  balanceOf: vi.fn(),
  decimals: vi.fn(),
}));
vi.mock("../../src/liquidity/oracle-usd-prices.ts", () => ({
  getLiquidityUsdPrices: vi.fn(),
}));
vi.mock("../../src/liquidity/v3-factory.ts", () => ({ findV3Pools: vi.fn() }));
vi.mock("../../src/liquidity/v3-subgraph.ts", () => ({
  fetchV3SubgraphPools: vi.fn(),
}));

it("refreshes a pool-ratio-priced pool and keeps the previous unpriced pool during a portal outage", async function () {
  const pricedAddress = "0x1111111111111111111111111111111111111111";
  const unpricedAddress = "0x2222222222222222222222222222222222222222";
  const token0 = "0xCa83DDE9c22254f58e771bE5E157773212AcBAc3";
  const token1 = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
  const previousPool: DexPool = {
    address: unpricedAddress,
    apr: 1,
    chainId: 1,
    coins: [],
    dex: "uniswap",
    rewards: [],
    tvlUsd: 50,
    volumeUsd24h: 2,
  };
  const previous = { pools: [previousPool], readAt: 999 };
  vi.mocked(findV3Pools).mockResolvedValue([
    { address: pricedAddress, fee: 500, token0, token1 },
    { address: unpricedAddress, fee: 500, token0, token1 },
  ]);
  vi.mocked(balanceOf).mockResolvedValue(100n * 10n ** 18n);
  vi.mocked(decimals).mockResolvedValue(18);
  vi.mocked(readContract).mockResolvedValue([2n ** 96n, 0, 0, 0, 0, 0, true]);
  vi.mocked(getLiquidityUsdPrices).mockRejectedValue(new Error("Portal down"));
  vi.mocked(fetchV3SubgraphPools).mockResolvedValue([
    {
      feeTier: 500,
      id: pricedAddress,
      subgraphPrices: [undefined, 1],
      volumeToken0: 20,
    },
  ]);

  const read = await getUniswapPools({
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
          apr: 1.825,
          chainId: 1,
          coins: [
            { address: token0, amount: 100, usdPrice: 1 },
            { address: token1, amount: 100, usdPrice: 1 },
          ],
          dex: "uniswap",
          rewards: [],
          tvlUsd: 200,
          volumeUsd24h: 20,
        },
      ],
      readAt: 1000,
    },
    previous,
  ]);
});
