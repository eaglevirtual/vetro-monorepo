import type { DexPool } from "@vetro-protocol/core";
import { beforeEach, expect, it, vi } from "vitest";

import worker from "../../src/index.ts";
import { getGaugedStrategies } from "../../src/liquidity/incentives.ts";
import { getVenuePools } from "../../src/liquidity/index.ts";
import { getCampaignGauges } from "../../src/liquidity/stake-dao.ts";
import { getLiveOpportunities } from "../../src/merkl.ts";
import { liquidityMerklRewardsTask } from "../../src/warm-tasks.ts";
import { createFakeKv } from "../utils/fake-kv.ts";

vi.mock("../../src/liquidity/index.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/liquidity/index.ts")>()),
  getVenuePools: vi.fn(),
}));
vi.mock("../../src/liquidity/incentives.ts", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../src/liquidity/incentives.ts")
  >()),
  getGaugedStrategies: vi.fn(),
}));
vi.mock("../../src/liquidity/stake-dao.ts", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../src/liquidity/stake-dao.ts")
  >()),
  getCampaignGauges: vi.fn(),
}));
vi.mock("../../src/merkl.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/merkl.ts")>()),
  getLiveOpportunities: vi.fn(),
}));

const address = "0x1111111111111111111111111111111111111111";
const campaignEnd = Math.floor(Date.now() / 1000) + 3600;
const campaignId = `0x${"1".repeat(64)}` as const;
const pool: DexPool = {
  address,
  apr: 1,
  chainId: 1,
  coins: [],
  dex: "sushi",
  rewards: [],
  tvlUsd: 10,
  volumeUsd24h: 2,
};

beforeEach(function () {
  vi.mocked(getVenuePools).mockImplementation(async function ({ venue }) {
    if (venue !== "sushi") {
      return { discoveredPools: [], pools: [] };
    }
    return { discoveredPools: [{ address, chainId: 1 }], pools: [pool] };
  });
  vi.mocked(getCampaignGauges).mockResolvedValue([]);
  vi.mocked(getGaugedStrategies).mockResolvedValue([]);
  vi.mocked(getLiveOpportunities).mockResolvedValue([
    {
      campaigns: [
        {
          apr: 3,
          campaignId,
          endTimestamp: campaignEnd,
          rewardToken: { address, chainId: 1 },
          startTimestamp: 0,
        },
      ],
      chainId: 1,
      id: "opportunity",
      identifier: address,
    },
  ]);
});

it("returns this request's Merkl rewards when both venue and Merkl keys are missing", async function () {
  const kv = createFakeKv();
  // KV reads may not see this request's writes yet.
  kv.get.mockResolvedValue(null);
  const pending: Promise<unknown>[] = [];
  const response = await worker.request(
    "/liquidity/pools",
    {},
    { CACHE_KV: kv.kv, ORIGINS: "http://localhost" } as Env,
    {
      passThroughOnException: vi.fn(),
      props: {},
      waitUntil: (promise) => pending.push(promise),
    },
  );
  await Promise.all(pending);

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual([
    {
      ...pool,
      rewards: [
        {
          apr: 3,
          source: "merkl",
          sourceMetadata: { campaignId, opportunityId: "opportunity" },
          tokens: [{ address, chainId: 1 }],
        },
      ],
    },
  ]);
  expect(getLiveOpportunities).toHaveBeenCalledWith({
    chainIds: [1, 43111],
    identifiers: [address],
  });
  expect(kv.puts).toContainEqual({
    key: liquidityMerklRewardsTask.key(),
    value: JSON.stringify([
      {
        apr: 3,
        campaignId,
        chainId: 1,
        end: campaignEnd,
        identifier: address,
        opportunityId: "opportunity",
        token: { address, chainId: 1 },
      },
    ]),
  });
});

it("returns 500 when an uncached Merkl read fails", async function () {
  vi.mocked(getLiveOpportunities).mockRejectedValue(new Error("Merkl down"));
  const kv = createFakeKv();
  const pending: Promise<unknown>[] = [];
  const response = await worker.request(
    "/liquidity/pools",
    {},
    { CACHE_KV: kv.kv, ORIGINS: "http://localhost" } as Env,
    {
      passThroughOnException: vi.fn(),
      props: {},
      waitUntil: (promise) => pending.push(promise),
    },
  );
  await Promise.all(pending);

  expect(response.status).toBe(500);
  expect(await kv.get(liquidityMerklRewardsTask.key())).toBeNull();
});
