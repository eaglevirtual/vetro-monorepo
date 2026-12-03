import { runQuery } from "../graphql.ts";

export const lastSwapPageSize = 100;

const lastSwapQuery = `
  query LastSwap($pool: String!, $since: BigInt!) {
    swaps(
      first: ${lastSwapPageSize}
      orderBy: blockNumber
      orderDirection: desc
      where: { pool: $pool, timestamp_lte: $since }
    ) {
      blockNumber
      logIndex
      tick
    }
  }
`;

type SwapPosition = { blockNumber: string; logIndex: number };

/**
 * Pick the last executed swap from rows read newest block first. The Graph
 * takes one `orderBy` field, so the rows of the top block come in any log
 * order, and the highest log index is the last swap. If every row belongs to
 * the top block, the block may have more swaps than the page holds.
 */
export function pickLastSwap<Swap extends SwapPosition>(swaps: Swap[]) {
  if (swaps.length === 0) {
    return undefined;
  }
  const topBlock = BigInt(swaps[0].blockNumber);
  const inTopBlock = swaps.filter(
    (swap) => BigInt(swap.blockNumber) === topBlock,
  );
  if (swaps.length >= lastSwapPageSize && inTopBlock.length === swaps.length) {
    throw new Error(
      `The last swap block ${topBlock} has ${lastSwapPageSize} or more swaps`,
    );
  }
  return inTopBlock.reduce((last, swap) =>
    swap.logIndex > last.logIndex ? swap : last,
  );
}

export async function fetchLastSwapTick({
  headers,
  pool,
  since,
  url,
}: {
  headers?: Record<string, string>;
  pool: string;
  since: number;
  url: string;
}) {
  const { swaps } = await runQuery<{
    swaps: (SwapPosition & { tick: string | null })[];
  }>({
    headers,
    query: lastSwapQuery,
    url,
    variables: { pool, since: String(since) },
  });
  const tick = pickLastSwap(swaps)?.tick;
  return tick ? Number(tick) : undefined;
}
