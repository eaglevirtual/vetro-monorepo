import type { Address } from "viem";
import { describe, expect, it, vi } from "vitest";

import type { V3SubgraphPool } from "../../src/liquidity/v3-subgraph.ts";
import {
  getV3PoolUsdValues,
  v3PoolUsdValues,
} from "../../src/liquidity/v3-usd-prices.ts";

const svetBtc: Address = "0x0cB9D84d4bcEc8d3D5B2d99a6F07f4605325987e";
const svusd: Address = "0x476310E34D2810f7d79C43A74E4D79405bd7a925";
const usdt: Address = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
const vetBtc: Address = "0xf196C68233464A16CFDa319a47c21f4cECa62001";
const vusd: Address = "0xCa83DDE9c22254f58e771bE5E157773212AcBAc3";

const buildSubgraphPool = ({
  subgraphPrices = [undefined, undefined],
  volumeToken0 = 0,
}: Partial<V3SubgraphPool>): V3SubgraphPool => ({
  feeTier: 500,
  id: "0x0000000000000000000000000000000000000001",
  subgraphPrices,
  volumeToken0,
});

describe("liquidity/v3PoolUsdValues", function () {
  it("does not read portal prices when the subgraph and pool ratio price both coins", async function () {
    const getPortalPrices = vi.fn().mockRejectedValue(new Error("Portal down"));
    const values = await getV3PoolUsdValues({
      getPortalPrices,
      subgraphPool: buildSubgraphPool({
        subgraphPrices: [2, undefined],
        volumeToken0: 400,
      }),
      token1PerToken0: 0.8,
      tokens: [vusd, svusd],
    });

    expect(values).toEqual({
      feesUsd24h: 0.4,
      usdPrices: [2, 2.5],
      volumeUsd24h: 800,
    });
    expect(getPortalPrices).not.toHaveBeenCalled();
  });

  it("rejects a pool that needs portal prices when the portal is unavailable", async function () {
    const error = new Error("Portal down");
    const getPortalPrices = vi.fn().mockRejectedValue(error);

    await expect(
      getV3PoolUsdValues({
        getPortalPrices,
        subgraphPool: buildSubgraphPool({}),
        token1PerToken0: 1,
        tokens: [vusd, svusd],
      }),
    ).rejects.toBe(error);
    expect(getPortalPrices).toHaveBeenCalledOnce();
  });

  it("takes each coin's subgraph price first and its portal price second", function () {
    const { usdPrices } = v3PoolUsdValues({
      portalPrices: { USDT: "1" },
      subgraphPool: buildSubgraphPool({ subgraphPrices: [0.99, undefined] }),
      token1PerToken0: 0.98,
      tokens: [vusd, usdt],
    });
    expect(usdPrices).toEqual([0.99, 1]);
  });

  it("prices a tracked token from the pool ratio instead of its portal peg price", function () {
    const { usdPrices } = v3PoolUsdValues({
      portalPrices: { USDT: "1" },
      subgraphPool: buildSubgraphPool({}),
      token1PerToken0: 0.98,
      tokens: [vusd, usdt],
    });
    expect(usdPrices).toEqual([0.98, 1]);
  });

  it("prices token0 from token1 and the pool ratio when token0 has no price", function () {
    const { usdPrices } = v3PoolUsdValues({
      portalPrices: { USDT: "1" },
      subgraphPool: buildSubgraphPool({}),
      token1PerToken0: 1.05,
      tokens: [svusd, vusd],
    });
    expect(usdPrices).toEqual([1.05, 1]);
  });

  it("prices token1 from token0 and the pool ratio when token1 has no price", function () {
    const { usdPrices } = v3PoolUsdValues({
      portalPrices: {},
      subgraphPool: buildSubgraphPool({ subgraphPrices: [2, undefined] }),
      token1PerToken0: 0.8,
      tokens: [vusd, svusd],
    });
    expect(usdPrices).toEqual([2, 2.5]);
  });

  it("values the token0 volume and takes the fee tier from it", function () {
    expect(
      v3PoolUsdValues({
        portalPrices: {},
        subgraphPool: buildSubgraphPool({
          subgraphPrices: [2, undefined],
          volumeToken0: 400,
        }),
        token1PerToken0: 1,
        tokens: [vusd, svusd],
      }),
    ).toEqual({ feesUsd24h: 0.4, usdPrices: [2, 2], volumeUsd24h: 800 });
  });

  it("returns no prices and a null volume when no source has a price", function () {
    expect(
      v3PoolUsdValues({
        portalPrices: {},
        subgraphPool: buildSubgraphPool({
          volumeToken0: 100,
        }),
        token1PerToken0: 1,
        tokens: [svetBtc, vetBtc],
      }),
    ).toEqual({
      feesUsd24h: null,
      usdPrices: [undefined, undefined],
      volumeUsd24h: null,
    });
  });

  it("does not derive a price from a pool with no ratio", function () {
    const { usdPrices } = v3PoolUsdValues({
      portalPrices: { USDT: "1" },
      subgraphPool: buildSubgraphPool({}),
      token1PerToken0: 0,
      tokens: [vusd, usdt],
    });
    expect(usdPrices).toEqual([1, 1]);
  });

  it("takes the portal prices and a null volume when the subgraph has no pool", function () {
    expect(
      v3PoolUsdValues({
        portalPrices: { USDT: "1" },
        subgraphPool: undefined,
        token1PerToken0: 0.98,
        tokens: [vusd, usdt],
      }),
    ).toEqual({ feesUsd24h: null, usdPrices: [0.98, 1], volumeUsd24h: null });
  });
});
