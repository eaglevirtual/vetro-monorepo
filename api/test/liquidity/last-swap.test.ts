import { describe, expect, it, vi } from "vitest";

import * as graphql from "../../src/graphql.ts";
import {
  fetchLastSwapTick,
  lastSwapPageSize,
  pickLastSwap,
} from "../../src/liquidity/last-swap.ts";

vi.mock("../../src/graphql.ts", () => ({
  runQuery: vi.fn(),
}));

describe("liquidity/last-swap/fetchLastSwapTick", function () {
  const params = {
    headers: { Authorization: "Bearer test-key" },
    pool: "0x6c2bd2f9711f204e595d334c6b7b672851b7d699",
    since: 1792911600,
    url: "https://subgraph.example/graphql",
  };

  it("queries newest blocks first and returns the last executed swap's tick", async function () {
    vi.mocked(graphql.runQuery).mockResolvedValue({
      swaps: [
        { blockNumber: "20", logIndex: 3, tick: "30" },
        { blockNumber: "20", logIndex: 9, tick: "-90" },
        { blockNumber: "20", logIndex: 5, tick: "50" },
        { blockNumber: "19", logIndex: 99, tick: "999" },
      ],
    });

    await expect(fetchLastSwapTick(params)).resolves.toBe(-90);

    expect(graphql.runQuery).toHaveBeenCalledExactlyOnceWith({
      headers: params.headers,
      query: expect.any(String),
      url: params.url,
      variables: { pool: params.pool, since: String(params.since) },
    });
    const [{ query }] = vi.mocked(graphql.runQuery).mock.calls[0];
    expect(query).toMatch(new RegExp(`first:\\s*${lastSwapPageSize}\\b`));
    expect(query).toMatch(/orderBy:\s*blockNumber\b/);
    expect(query).toMatch(/orderDirection:\s*desc\b/);
    expect(query).toMatch(
      /where:\s*\{\s*pool:\s*\$pool,\s*timestamp_lte:\s*\$since\s*\}/,
    );
    expect(query).toMatch(/\)\s*\{\s*blockNumber\s+logIndex\s+tick\s*\}/);
  });

  it.each([
    { expected: undefined, swaps: [] },
    {
      expected: undefined,
      swaps: [{ blockNumber: "20", logIndex: 9, tick: null }],
    },
    {
      expected: 0,
      swaps: [{ blockNumber: "20", logIndex: 9, tick: "0" }],
    },
  ])("returns $expected for $swaps", async function ({ expected, swaps }) {
    vi.mocked(graphql.runQuery).mockResolvedValue({ swaps });

    await expect(fetchLastSwapTick(params)).resolves.toBe(expected);
  });
});

describe("liquidity/last-swap/pickLastSwap", function () {
  it("returns undefined when there are no swaps", function () {
    expect(pickLastSwap([])).toBeUndefined();
  });

  it("picks the highest log index among the swaps of the top block", function () {
    const swaps = [
      { blockNumber: "20", logIndex: 3, tick: "30" },
      { blockNumber: "20", logIndex: 9, tick: "90" },
      { blockNumber: "20", logIndex: 5, tick: "50" },
      { blockNumber: "19", logIndex: 99, tick: "-1" },
    ];

    expect(pickLastSwap(swaps)).toEqual({
      blockNumber: "20",
      logIndex: 9,
      tick: "90",
    });
  });

  it("accepts a full page that spans two blocks", function () {
    const swaps = [
      { blockNumber: "20", logIndex: 3 },
      { blockNumber: "20", logIndex: 9 },
      ...Array.from({ length: lastSwapPageSize - 2 }, (_, logIndex) => ({
        blockNumber: "19",
        logIndex: logIndex + 10,
      })),
    ];

    expect(pickLastSwap(swaps)).toEqual({ blockNumber: "20", logIndex: 9 });
  });

  it("throws when the top block fills the whole page", function () {
    const swaps = Array.from({ length: lastSwapPageSize }, (_, logIndex) => ({
      blockNumber: "20",
      logIndex,
    }));

    expect(() => pickLastSwap(swaps)).toThrow();
  });
});
