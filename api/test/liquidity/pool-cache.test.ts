import type { DexPool } from "@vetro-protocol/core";
import type { Address } from "viem";
import { describe, expect, it } from "vitest";

import {
  freshVenuePools,
  mergeMerklRewards,
  mergeVenuePools,
  type CachedVenuePools,
} from "../../src/liquidity/pool-cache.ts";

const nowSeconds = 1_000_000;
const currentAddress = "0x1111111111111111111111111111111111111111";
const failedAddress = "0x2222222222222222222222222222222222222222";
const removedAddress = "0x3333333333333333333333333333333333333333";

const pool = ({
  address,
  range,
  tvlUsd,
}: {
  address: Address;
  range?: DexPool["range"];
  tvlUsd: number;
}): DexPool => ({
  address,
  apr: 1,
  chainId: 1,
  coins: [],
  dex: "sushi",
  range,
  rewards: [],
  tvlUsd,
  volumeUsd24h: 1,
});

const cachedPool = (pools: DexPool[], readAt: number) => ({ pools, readAt });

describe("liquidity/pool-cache", function () {
  it("keeps a failed discovered pool's full-range and range rows, but drops removed and expired pools", function () {
    const previous: CachedVenuePools = [
      cachedPool(
        [pool({ address: currentAddress, tvlUsd: 10 })],
        nowSeconds - 1,
      ),
      cachedPool(
        [
          pool({ address: failedAddress, tvlUsd: 20 }),
          pool({
            address: failedAddress,
            range: { lowerPrice: 0.9, upperPrice: 1.1 },
            tvlUsd: 5,
          }),
        ],
        nowSeconds - 60,
      ),
      cachedPool(
        [pool({ address: removedAddress, tvlUsd: 30 })],
        nowSeconds - 60,
      ),
      cachedPool(
        [
          pool({
            address: "0x4444444444444444444444444444444444444444",
            tvlUsd: 40,
          }),
        ],
        nowSeconds - 24 * 60 * 60,
      ),
    ];
    const result = mergeVenuePools({
      nowSeconds,
      previous,
      read: {
        discoveredPools: [
          { address: currentAddress, chainId: 1 },
          { address: failedAddress, chainId: 1 },
          {
            address: "0x4444444444444444444444444444444444444444",
            chainId: 1,
          },
        ],
        pools: [pool({ address: currentAddress, tvlUsd: 100 })],
      },
    });

    expect(result).toEqual([
      cachedPool([pool({ address: currentAddress, tvlUsd: 100 })], nowSeconds),
      previous[1],
    ]);
    expect(freshVenuePools({ cached: result, nowSeconds })).toHaveLength(3);
  });

  it.each([
    { ageSeconds: 86399, expired: false },
    { ageSeconds: 86400, expired: true },
    { ageSeconds: 86401, expired: true },
  ])(
    "excludes a cached pool unit at age $ageSeconds seconds only if expired",
    function ({ ageSeconds, expired }) {
      const rows = [
        pool({ address: currentAddress, tvlUsd: 100 }),
        pool({
          address: currentAddress,
          range: { lowerPrice: 0.9, upperPrice: 1.1 },
          tvlUsd: 20,
        }),
      ];

      expect(
        freshVenuePools({
          cached: [cachedPool(rows, nowSeconds - ageSeconds)],
          nowSeconds,
        }),
      ).toEqual(expired ? [] : rows);
    },
  );

  it("does not keep a failed pool when it has no prior value", function () {
    expect(
      mergeVenuePools({
        nowSeconds,
        previous: null,
        read: {
          discoveredPools: [{ address: failedAddress, chainId: 1 }],
          pools: [],
        },
      }),
    ).toEqual([]);
  });

  it("keeps the previous pool unit when one fresh range row has non-finite data", function () {
    const previousRows = [
      pool({ address: currentAddress, tvlUsd: 50 }),
      pool({
        address: currentAddress,
        range: { lowerPrice: 0.9, upperPrice: 1.1 },
        tvlUsd: 10,
      }),
    ];
    const result = mergeVenuePools({
      nowSeconds,
      previous: [cachedPool(previousRows, nowSeconds - 1)],
      read: {
        discoveredPools: [{ address: currentAddress, chainId: 1 }],
        pools: [
          pool({ address: currentAddress, tvlUsd: 100 }),
          pool({
            address: currentAddress,
            range: { lowerPrice: 0.9, upperPrice: 1.1 },
            tvlUsd: Number.NaN,
          }),
        ],
      },
    });

    expect(result).toEqual([cachedPool(previousRows, nowSeconds - 1)]);
  });

  it("replaces queried Merkl rewards and keeps unqueried ones", function () {
    const retained = {
      apr: 2,
      campaignId: `0x${"1".repeat(64)}` as const,
      chainId: 1,
      end: nowSeconds + 1,
      identifier: failedAddress,
      opportunityId: "retained",
      token: { address: currentAddress, chainId: 1 },
    };
    const replaced = {
      ...retained,
      end: nowSeconds - 1,
      identifier: currentAddress,
      opportunityId: "replaced",
    };
    const fresh = {
      ...replaced,
      apr: 3,
      end: nowSeconds + 10,
      opportunityId: "fresh",
    };
    const result = mergeMerklRewards({
      previous: [retained, replaced],
      queriedIdentifiers: [{ address: currentAddress, chainId: 1 }],
      rewards: [fresh],
    });

    expect(result).toEqual([retained, fresh]);
  });
});
