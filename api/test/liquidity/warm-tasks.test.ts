import type { Context } from "hono";
import { expect, it, vi } from "vitest";

import { getLiveOpportunities } from "../../src/merkl.ts";
import { readWarmedTask } from "../../src/warm-cache.ts";
import {
  liquidityMerklRewardsTask,
  liquidityVenuePoolsTask,
} from "../../src/warm-tasks.ts";
import { createFakeKv } from "../utils/fake-kv.ts";

vi.mock("../../src/merkl.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/merkl.ts")>()),
  getLiveOpportunities: vi.fn(),
}));

it("recomputes Merkl rewards on the first request with only a legacy rewards cache", async function () {
  const address = "0x1111111111111111111111111111111111111111";
  const nowSeconds = Math.floor(Date.now() / 1000);
  const campaignId = `0x${"1".repeat(64)}` as const;
  const kv = createFakeKv({
    store: {
      "liquidity:merkl-rewards": [{ apr: 99, chainId: 1, identifier: address }],
      [liquidityVenuePoolsTask.key("sushi")]: [
        {
          pools: [
            {
              address,
              apr: 1,
              chainId: 1,
              coins: [],
              dex: "sushi",
              rewards: [],
              tvlUsd: 10,
              volumeUsd24h: 1,
            },
          ],
          readAt: nowSeconds,
        },
      ],
    },
  });
  vi.mocked(getLiveOpportunities).mockResolvedValue([
    {
      campaigns: [
        {
          apr: 3,
          campaignId,
          endTimestamp: nowSeconds + 3600,
          rewardToken: { address, chainId: 1 },
          startTimestamp: nowSeconds - 3600,
        },
      ],
      chainId: 1,
      id: "opportunity",
      identifier: address,
    },
  ]);
  const pending: Promise<unknown>[] = [];
  const c = {
    env: { CACHE_KV: kv.kv },
    executionCtx: {
      waitUntil: (promise: Promise<unknown>) => pending.push(promise),
    },
  } as unknown as Context<{ Bindings: Env }>;

  const result = await readWarmedTask({ c, task: liquidityMerklRewardsTask });
  await Promise.all(pending);

  expect(result).toEqual([
    {
      apr: 3,
      campaignId,
      chainId: 1,
      end: nowSeconds + 3600,
      identifier: address,
      opportunityId: "opportunity",
      token: { address, chainId: 1 },
    },
  ]);
  expect(getLiveOpportunities).toHaveBeenCalledWith({
    chainIds: [1, 43111],
    identifiers: [address],
  });
  expect(await kv.get(liquidityMerklRewardsTask.key())).toEqual(result);
});
