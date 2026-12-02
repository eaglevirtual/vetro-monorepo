import type { DexPool } from "@vetro-protocol/core";
import type { Address } from "viem";

import { containsNonFiniteNumber, warmCacheTtlSeconds } from "../warm-cache.ts";

import type { MerklIdentifier, MerklReward } from "./incentives.ts";

export type PoolIdentity = { address: Address; chainId: number };

export type VenuePoolsRead = {
  discoveredPools: PoolIdentity[];
  pools: DexPool[];
};

type CachedVenuePool = { pools: DexPool[]; readAt: number };
export type CachedVenuePools = CachedVenuePool[];

const poolIdentityKey = ({ address, chainId }: PoolIdentity) =>
  `${chainId}:${address.toLowerCase()}`;

const groupPools = function (pools: DexPool[]) {
  const groupedPools = pools.reduce<CachedVenuePools>(function (groups, pool) {
    const key = poolIdentityKey(pool);
    const group = groups.find(
      (candidate) => poolIdentityKey(candidate.pools[0]) === key,
    );
    if (group) {
      group.pools.push(pool);
    } else {
      groups.push({ pools: [pool], readAt: 0 });
    }
    return groups;
  }, []);
  return groupedPools.filter(function (group) {
    if (group.pools.some(containsNonFiniteNumber)) {
      console.warn(
        `Ignoring liquidity pool ${group.pools[0].address} with non-finite data`,
      );
      return false;
    }
    return true;
  });
};

function normalizeVenuePools(
  cached: CachedVenuePools | DexPool[] | null,
  nowSeconds: number,
) {
  if (!cached) {
    return [];
  }
  if (Array.isArray(cached)) {
    if (cached.every((item): item is CachedVenuePool => "readAt" in item)) {
      return cached;
    }
    return groupPools(cached).map((group) => ({
      ...group,
      readAt: nowSeconds,
    }));
  }
  return [];
}

export function mergeVenuePools({
  nowSeconds,
  previous,
  read,
}: {
  nowSeconds: number;
  previous: CachedVenuePools | DexPool[] | null;
  read: VenuePoolsRead;
}) {
  const previousByKey = new Map(
    normalizeVenuePools(previous, nowSeconds).map((group) => [
      poolIdentityKey(group.pools[0]),
      group,
    ]),
  );
  const freshByKey = new Map(
    groupPools(read.pools).map((group) => [
      poolIdentityKey(group.pools[0]),
      { ...group, readAt: nowSeconds },
    ]),
  );
  return read.discoveredPools.flatMap(function (identity) {
    const key = poolIdentityKey(identity);
    const fresh = freshByKey.get(key);
    if (fresh) {
      return [fresh];
    }
    const old = previousByKey.get(key);
    return old && nowSeconds - old.readAt < warmCacheTtlSeconds ? [old] : [];
  });
}

export const freshVenuePools = ({
  cached,
  nowSeconds,
}: {
  cached: CachedVenuePools | DexPool[] | null;
  nowSeconds: number;
}) =>
  normalizeVenuePools(cached, nowSeconds)
    .filter((group) => nowSeconds - group.readAt < warmCacheTtlSeconds)
    .flatMap((group) => group.pools);

export function mergeMerklRewards({
  previous,
  queriedIdentifiers,
  rewards,
}: {
  previous: MerklReward[] | null;
  queriedIdentifiers: MerklIdentifier[];
  rewards: MerklReward[];
}) {
  const queriedKeys = new Set(queriedIdentifiers.map(poolIdentityKey));
  return [
    ...(previous ?? []).filter(
      (reward) =>
        !queriedKeys.has(
          poolIdentityKey({
            address: reward.identifier,
            chainId: reward.chainId,
          }),
        ),
    ),
    ...rewards,
  ];
}
