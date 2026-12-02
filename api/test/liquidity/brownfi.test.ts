import type { DexPool } from "@vetro-protocol/core";
import type { Client } from "viem";
import { expect, it, vi } from "vitest";

import { runQuery } from "../../src/graphql.ts";
import { getBrownfiPools } from "../../src/liquidity/brownfi.ts";
import { getLiquidityUsdPrices } from "../../src/liquidity/oracle-usd-prices.ts";
import { mergeVenuePools } from "../../src/liquidity/pool-cache.ts";

vi.mock("../../src/graphql.ts", () => ({ runQuery: vi.fn() }));
vi.mock("../../src/liquidity/oracle-usd-prices.ts", () => ({
  getLiquidityUsdPrices: vi.fn(),
}));

it("refreshes a derived-price pool and keeps the previous unpriced pool during a portal outage", async function () {
  const pricedAddress = "0x1111111111111111111111111111111111111111";
  const unpricedAddress = "0x2222222222222222222222222222222222222222";
  const token0 = "0x3333333333333333333333333333333333333333";
  const token1 = "0x4444444444444444444444444444444444444444";
  const previousPool: DexPool = {
    address: unpricedAddress,
    apr: 1,
    chainId: 43111,
    coins: [],
    dex: "brownfi",
    dexMetadata: { fee: 3000, overrideFee: 0 },
    rewards: [],
    tvlUsd: 50,
    volumeUsd24h: 2,
  };
  const previous = { pools: [previousPool], readAt: 999 };
  const rawPool = {
    fee: "3000",
    id: pricedAddress,
    overrideFee: "0",
    poolHourData: [{ feesUSD: "1", volumeUSD: "10" }],
    token0: { derivedMatic: "0.5", id: token0 },
    token1: { derivedMatic: "1", id: token1 },
    totalValueLockedToken0: "2",
    totalValueLockedToken1: "3",
  };
  vi.mocked(getLiquidityUsdPrices).mockRejectedValue(new Error("Portal down"));
  vi.mocked(runQuery).mockResolvedValue({
    bundles: [{ maticPriceUSD: "2" }],
    pools: [
      rawPool,
      {
        ...rawPool,
        id: unpricedAddress,
        token0: { ...rawPool.token0, derivedMatic: "0" },
      },
    ],
  });

  const read = await getBrownfiPools({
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
          apr: 4562.5,
          chainId: 43111,
          coins: [
            { address: token0, amount: 2, usdPrice: 1 },
            { address: token1, amount: 3, usdPrice: 2 },
          ],
          dex: "brownfi",
          dexMetadata: { fee: 3000, overrideFee: 0 },
          rewards: [],
          tvlUsd: 8,
          volumeUsd24h: 10,
        },
      ],
      readAt: 1000,
    },
    previous,
  ]);
});
