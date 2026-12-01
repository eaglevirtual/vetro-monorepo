import type { Client } from "viem";
import { expect, it, vi } from "vitest";

import { runQuery } from "../../src/graphql.ts";
import { getLiquidityUsdPrices } from "../../src/liquidity/oracle-usd-prices.ts";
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
