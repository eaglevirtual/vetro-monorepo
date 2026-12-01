import { knownTokens, type DexPool } from "@vetro-protocol/core";
import fetchJson from "tiny-fetch-json";
import {
  type Address,
  checksumAddress,
  type Client,
  formatUnits,
  isAddressEqual,
  zeroAddress,
} from "viem";
import { mainnet } from "viem/chains";

import { getLiquidityUsdPrices } from "./oracle-usd-prices.ts";
import type { PoolIdentity } from "./pool-cache.ts";
import { poolTvlUsd } from "./pool-metrics.ts";
import { portalUsdPrice } from "./portal-usd-price.ts";
import { isTrackedToken } from "./tracked-tokens.ts";

export const crvAddress = knownTokens.find(
  (token) => token.chainId === mainnet.id && token.symbol === "CRV",
)!.address;

const curveApiUrl = "https://api.curve.finance/api";

type CurveCoin = {
  address: Address;
  decimals: string;
  poolBalance: string;
  usdPrice: number | null;
};

type CurveApiPool = {
  address: Address;
  coins: CurveCoin[];
  gaugeAddress?: Address;
  gaugeCrvApy: (number | null)[] | null;
  id: string;
  lpTokenAddress?: Address;
  usdTotal: number | undefined;
};

type CurveVolume = {
  address: Address;
  latestDailyApyPcent: number;
  volumeUSD: number;
};

const toGaugeAddress = (address: Address | undefined) =>
  address && !isAddressEqual(address, zeroAddress)
    ? checksumAddress(address)
    : undefined;

const coinAmount = (coin: CurveCoin) =>
  Number(formatUnits(BigInt(coin.poolBalance), Number(coin.decimals)));

const hasUnpricedCoin = (pool: CurveApiPool) =>
  pool.coins.some(
    (coin) => coin.usdPrice === null && BigInt(coin.poolBalance) > 0n,
  );

const coinUsdPrice = ({
  coin,
  prices,
}: {
  coin: CurveCoin;
  prices: Record<string, string>;
}) =>
  coin.usdPrice ??
  portalUsdPrice({
    address: coin.address,
    chainId: mainnet.id,
    prices,
  });

const getPoolTvlUsd = function ({
  pool,
  prices,
}: {
  pool: CurveApiPool;
  prices: Record<string, string>;
}) {
  if (!hasUnpricedCoin(pool)) {
    return typeof pool.usdTotal === "number" && Number.isFinite(pool.usdTotal)
      ? pool.usdTotal
      : null;
  }
  return poolTvlUsd(
    pool.coins.map((coin) => ({
      amount: coinAmount(coin),
      usdPrice:
        coinUsdPrice({ coin, prices }) ??
        (BigInt(coin.poolBalance) > 0n ? undefined : 0),
    })),
  );
};

const buildPool = function ({
  pool,
  prices,
  volume,
}: {
  pool: CurveApiPool;
  prices: Record<string, string>;
  volume: CurveVolume | undefined;
}): DexPool {
  const tvlUsd = getPoolTvlUsd({ pool, prices });
  const gaugeAddress = toGaugeAddress(pool.gaugeAddress);
  const gaugeApr = pool.gaugeCrvApy?.[0] ?? 0;
  const hasGaugeReward = gaugeAddress !== undefined && gaugeApr > 0;
  return {
    address: checksumAddress(pool.address),
    apr: tvlUsd === null ? null : (volume?.latestDailyApyPcent ?? 0),
    chainId: mainnet.id,
    coins: pool.coins.map((coin) => ({
      address: checksumAddress(coin.address),
      amount: coinAmount(coin),
      usdPrice: coinUsdPrice({ coin, prices }) ?? null,
    })),
    dex: "curve",
    dexMetadata: {
      gaugeAddress,
      lpTokenAddress:
        pool.lpTokenAddress && checksumAddress(pool.lpTokenAddress),
      poolId: pool.id,
    },
    rewards: hasGaugeReward
      ? [
          {
            apr: gaugeApr,
            aprMax: pool.gaugeCrvApy?.[1] ?? gaugeApr,
            source: "curveGauge",
            sourceMetadata: { gaugeAddress },
            tokens: [{ address: crvAddress, chainId: mainnet.id }],
          },
        ]
      : [],
    tvlUsd,
    volumeUsd24h: volume?.volumeUSD ?? 0,
  };
};

// The Curve API cannot filter pools by token, so this loads every pool.
export async function getCurvePools({
  client,
  portalApiUrl,
}: {
  client: Client;
  portalApiUrl: string;
}) {
  const [poolsResult, volumesResult] = await Promise.allSettled([
    fetchJson(`${curveApiUrl}/getPools/all/ethereum`) as Promise<{
      data: { poolData: CurveApiPool[] };
    }>,
    fetchJson(`${curveApiUrl}/getVolumes/ethereum`) as Promise<{
      data: { pools: CurveVolume[] };
    }>,
  ]);
  if (poolsResult.status === "rejected") {
    throw poolsResult.reason;
  }
  const pools = poolsResult.value.data.poolData.filter((pool) =>
    pool.coins.some((coin) => isTrackedToken(coin.address)),
  );
  const discoveredPools: PoolIdentity[] = pools.map((pool) => ({
    address: checksumAddress(pool.address),
    chainId: mainnet.id,
  }));
  if (volumesResult.status === "rejected") {
    console.warn(`Failed to get Curve pool volumes: ${volumesResult.reason}`);
    return { discoveredPools, pools: [] };
  }
  const volumes = new Map(
    volumesResult.value.data.pools.map((volume) => [
      volume.address.toLowerCase(),
      volume,
    ]),
  );
  let prices: Record<string, string> = {};
  if (pools.some((pool) => pool.coins.some((coin) => coin.usdPrice === null))) {
    try {
      prices = await getLiquidityUsdPrices({ client, portalApiUrl });
    } catch (error) {
      console.warn(
        `Failed to get Curve liquidity USD prices: ${error.message}`,
      );
      return { discoveredPools, pools: [] };
    }
  }
  const results = await Promise.allSettled(
    pools.map((pool) =>
      Promise.resolve().then(() =>
        buildPool({
          pool,
          prices,
          volume: volumes.get(pool.address.toLowerCase()),
        }),
      ),
    ),
  );
  results.forEach(function (result, index) {
    if (result.status === "rejected") {
      console.warn(
        `Failed to get Curve pool ${pools[index].address}: ${result.reason}`,
      );
    }
  });
  return {
    discoveredPools,
    pools: results.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : [],
    ),
  };
}
