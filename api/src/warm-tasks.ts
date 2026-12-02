import type { DexPool } from "@vetro-protocol/core";
import { stakingVaultAddresses } from "@vetro-protocol/earn";
import { gatewayAddresses } from "@vetro-protocol/gateway";

import {
  getBalanceSheet,
  getStaked,
  getTreasuryComposition,
  getTvl,
} from "./analytics.ts";
import { convertBigIntsToString } from "./convert-bigints-to-string.ts";
import {
  gaugedStrategiesKey,
  getGaugedStrategies,
  getMerklRewards,
  merklIdentifiersForPools,
  type MerklReward,
  strategyMatchesPool,
} from "./liquidity/incentives.ts";
import { getVenuePools, venues } from "./liquidity/index.ts";
import {
  freshVenuePools,
  mergeMerklRewards,
  mergeVenuePools,
  type CachedVenuePools,
} from "./liquidity/pool-cache.ts";
import {
  getCampaignGauges,
  strategyRewardsApr,
} from "./liquidity/stake-dao.ts";
import { withTimeout } from "./utils/promises.ts";
import { getApyForVault } from "./variable-stake.ts";
import { globalWarmTask, keyedWarmTask } from "./warm-cache.ts";

// Warms `GET /analytics/treasury/:gatewayAddress`
export const treasuryTask = keyedWarmTask({
  cron: "*/5 * * * *",
  items: gatewayAddresses,
  key: (gatewayAddress) => `analytics:treasury:${gatewayAddress}`,
  produce: (env, gatewayAddress) =>
    getTreasuryComposition({
      gatewayAddress,
      kv: env.CACHE_KV,
      url: env.CUSTOM_RPC_URL_MAINNET,
    }).then(convertBigIntsToString),
});

// Warms `GET /analytics/balance-sheet/:gatewayAddress`
export const balanceSheetTask = keyedWarmTask({
  cron: "*/5 * * * *",
  items: gatewayAddresses,
  key: (gatewayAddress) => `analytics:balance-sheet:${gatewayAddress}`,
  produce: (env, gatewayAddress) =>
    getBalanceSheet({
      gatewayAddress,
      url: env.CUSTOM_RPC_URL_MAINNET,
    }).then(convertBigIntsToString),
});

// Warms `GET /analytics/tvl/:gatewayAddress`
export const tvlTask = keyedWarmTask({
  cron: "* * * * *",
  items: gatewayAddresses,
  key: (gatewayAddress) => `analytics:tvl:${gatewayAddress}`,
  produce: (env, gatewayAddress) =>
    getTvl({
      gatewayAddress,
      url: env.CUSTOM_RPC_URL_MAINNET,
    }).then(convertBigIntsToString),
});

// Warms `GET /analytics/staked/:gatewayAddress`
export const stakedTask = keyedWarmTask({
  cron: "* * * * *",
  items: gatewayAddresses,
  key: (gatewayAddress) => `analytics:staked:${gatewayAddress}`,
  produce: (env, gatewayAddress) =>
    getStaked({
      gatewayAddress,
      url: env.CUSTOM_RPC_URL_MAINNET,
    }).then(convertBigIntsToString),
});

// Warms one value per staking vault for GET /variable-stake/apy,
// /analytics/net-revenue/:gatewayAddress and the APY history live point.
export const apyTask = keyedWarmTask({
  cron: "* * * * *",
  items: stakingVaultAddresses,
  key: (stakingVaultAddress) =>
    `variable-stake:apy:${stakingVaultAddress.toLowerCase()}`,
  produce: (env, stakingVaultAddress) =>
    getApyForVault({
      rpcUrl: env.CUSTOM_RPC_URL_MAINNET,
      vaultAddress: stakingVaultAddress,
    }),
});

const nowSeconds = () => Math.floor(Date.now() / 1000);
const liquidityVenuePoolsKey = (venue: (typeof venues)[number]) =>
  `liquidity:pools:${venue}`;
const liquidityMerklRewardsKey = () => "liquidity:merkl-rewards:v2";

export const liquidityVenuePoolsTask = keyedWarmTask({
  cron: "*/5 * * * *",
  items: venues,
  key: liquidityVenuePoolsKey,
  async produce(env, venue) {
    const now = nowSeconds();
    const [read, previous] = await Promise.all([
      withTimeout(
        getVenuePools({
          nowSeconds: now,
          portalApiUrl: env.PORTAL_API_URL,
          rpcUrl: env.CUSTOM_RPC_URL_MAINNET,
          subgraphApiKey: env.SUBGRAPH_API_KEY,
          venue,
        }),
      ),
      env.CACHE_KV.get<CachedVenuePools | DexPool[]>(
        liquidityVenuePoolsKey(venue),
        "json",
      ),
    ]);
    const merged = mergeVenuePools({ nowSeconds: now, previous, read });
    if (read.discoveredPools.length > 0 && merged.length === 0) {
      throw new Error(`No readable or cached DEX pools for ${venue}`);
    }
    return merged;
  },
});

export const liquidityCampaignGaugesTask = globalWarmTask({
  cron: "*/5 * * * *",
  key: () => "liquidity:campaign-gauges",
  produce: () => withTimeout(getCampaignGauges(nowSeconds())),
});

export const liquidityMerklRewardsTask = globalWarmTask({
  cron: "1-59/5 * * * *",
  key: liquidityMerklRewardsKey,
  async produce(env) {
    const now = nowSeconds();
    const [cached, previous] = await Promise.all([
      Promise.all(
        venues.map((venue) =>
          env.CACHE_KV.get<CachedVenuePools | DexPool[]>(
            liquidityVenuePoolsKey(venue),
            "json",
          ),
        ),
      ),
      env.CACHE_KV.get<MerklReward[]>(liquidityMerklRewardsKey(), "json"),
    ]);
    const pools = cached.flatMap((venuePools) =>
      freshVenuePools({ cached: venuePools, nowSeconds: now }),
    );
    if (pools.length === 0) {
      throw new Error("No cached DEX pools to read Merkl rewards for");
    }
    const rewards = await withTimeout(
      getMerklRewards({ nowSeconds: now, pools }),
    );
    return mergeMerklRewards({
      previous,
      queriedIdentifiers: merklIdentifiersForPools(pools),
      rewards,
    });
  },
});

export const liquidityStrategiesTask = globalWarmTask({
  cron: "1-59/5 * * * *",
  key: () => gaugedStrategiesKey,
  async produce(env) {
    const [pools, strategies] = await Promise.all([
      env.CACHE_KV.get<CachedVenuePools | DexPool[]>(
        liquidityVenuePoolsKey("curve"),
        "json",
      ),
      withTimeout(getGaugedStrategies()),
    ]);
    const curvePools = freshVenuePools({
      cached: pools,
      nowSeconds: nowSeconds(),
    });
    for (const strategy of strategies) {
      const matchesPool = curvePools.some((pool) =>
        strategyMatchesPool({ pool, strategy }),
      );
      if (matchesPool) {
        strategyRewardsApr(strategy);
      }
    }
    return strategies;
  },
});

export const warmTasks = [
  treasuryTask,
  balanceSheetTask,
  tvlTask,
  stakedTask,
  apyTask,
  liquidityVenuePoolsTask,
  liquidityCampaignGaugesTask,
  liquidityMerklRewardsTask,
  liquidityStrategiesTask,
];
