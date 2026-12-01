import * as Sentry from "@sentry/cloudflare";
import { sVetBtcAddress, sVusdAddress } from "@vetro-protocol/earn";
import { type Context, Hono, type Next } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cache } from "hono/cache";
import { cors } from "hono/cors";
import { type Address, checksumAddress } from "viem";

import { getApyHistory } from "./apy-history.ts";
import * as borrow from "./borrow.ts";
import {
  maxRequestBytes,
  sendContactConfirmation,
  sendContactEmail,
  validateContactForm,
  verifyTurnstile,
} from "./contact.ts";
import { convertBigIntsToString } from "./convert-bigints-to-string.ts";
import {
  getHemiEarnIndexer,
  getVetroAppSubgraph,
  getVeVetroSubgraph,
} from "./env.ts";
import { UpstreamGraphQLError } from "./graphql.ts";
import { getCostBasis as getHemiEarnCostBasis } from "./hemi-earn/cost-basis.ts";
import { getRequests as getHemiEarnRequests } from "./hemi-earn/requests.ts";
import {
  getCurrentTerms,
  getTermsSigningData,
  isIssuedAtInWindow,
  parseAcceptanceRequest,
  verifyAcceptanceSignature,
} from "./hemi-earn-terms.ts";
import { addIncentives, getMerklRewards } from "./liquidity/incentives.ts";
import { venues } from "./liquidity/index.ts";
import { excludeLowTvlPools } from "./liquidity/low-tvl.ts";
import { freshVenuePools } from "./liquidity/pool-cache.ts";
import { getNetRevenue } from "./net-revenue.ts";
import {
  validateAddress,
  validateGatewayAddress,
  validateParam,
  validateQueryParams,
  validateStakingVaultAddress,
} from "./param-validators.ts";
import { securityHeaders } from "./security-headers.ts";
import { getShareValueHistory } from "./share-value-history.ts";
import { getAcceptance, saveAcceptance } from "./terms-acceptance-store.ts";
import { getTotalDepositsHistory } from "./total-deposits-history.ts";
import { getTvlHistory } from "./tvl-history.ts";
import {
  fulfilledValues,
  throwIfAllRejected,
  valueOrEmpty,
  withTimeout,
} from "./utils/promises.ts";
import { createOriginFn, parseOrigins } from "./validate-origin.ts";
import * as variableStake from "./variable-stake.ts";
import { getVaultComposition } from "./vault-composition.ts";
import { validPeriods as vaultHistoryValidPeriods } from "./vault-history-period.ts";
import { getVeVetro } from "./ve-vetro.ts";
import { readWarmedTask, warmScheduled } from "./warm-cache.ts";
import {
  apyTask,
  balanceSheetTask,
  liquidityCampaignGaugesTask,
  liquidityMerklRewardsTask,
  liquidityStrategiesTask,
  liquidityVenuePoolsTask,
  stakedTask,
  treasuryTask,
  tvlTask,
  warmTasks,
} from "./warm-tasks.ts";
import { getYieldSummary } from "./yield-summary.ts";

const app = new Hono<{ Bindings: Env }>();

app.use("*", async function (c, next) {
  const origins = parseOrigins(c.env.ORIGINS!);
  const originFn = createOriginFn(origins);
  return cors({ origin: originFn })(c, next);
});

app.use("*", securityHeaders);

app.on(
  "GET",
  [
    "/analytics/balance-sheet/:gatewayAddress",
    // Deprecated: the VETRO landing site still reads this route.
    "/analytics/collateralization-ratio/:gatewayAddress",
  ],
  validateGatewayAddress,
  cache({
    cacheControl: "max-age=60",
    cacheName: "vetro-api",
  }),
  async function (c) {
    try {
      const gatewayAddress = c.get("gatewayAddress");
      const data = await readWarmedTask({
        c,
        item: gatewayAddress,
        task: balanceSheetTask,
      });
      return c.json(data);
    } catch (error) {
      throw new Error(`Failed to get balance sheet: ${error.message}`);
    }
  },
);

app.get(
  "/analytics/tvl/:gatewayAddress",
  validateGatewayAddress,
  cache({
    cacheControl: "max-age=60",
    cacheName: "vetro-api",
  }),
  async function (c) {
    try {
      const gatewayAddress = c.get("gatewayAddress");
      const data = await readWarmedTask({
        c,
        item: gatewayAddress,
        task: tvlTask,
      });
      return c.json(data);
    } catch (error) {
      throw new Error(`Failed to get TVL: ${error.message}`);
    }
  },
);

app.get(
  "/analytics/staked/:gatewayAddress",
  validateGatewayAddress,
  cache({
    cacheControl: "max-age=60",
    cacheName: "vetro-api",
  }),
  async function (c) {
    try {
      const gatewayAddress = c.get("gatewayAddress");
      const data = await readWarmedTask({
        c,
        item: gatewayAddress,
        task: stakedTask,
      });
      return c.json(data);
    } catch (error) {
      throw new Error(`Failed to get staked total: ${error.message}`);
    }
  },
);

app.get(
  "/analytics/treasury/:gatewayAddress",
  validateGatewayAddress,
  cache({
    cacheControl: "max-age=60",
    cacheName: "vetro-api",
  }),
  async function (c) {
    try {
      const gatewayAddress = c.get("gatewayAddress");
      const data = await readWarmedTask({
        c,
        item: gatewayAddress,
        task: treasuryTask,
      });
      return c.json(data);
    } catch (error) {
      throw new Error(`Failed to get treasury composition: ${error.message}`);
    }
  },
);

app.get(
  "/analytics/yield/:gatewayAddress",
  validateGatewayAddress,
  cache({
    cacheControl: "max-age=60",
    cacheName: "vetro-api",
  }),
  async function (c) {
    try {
      const data = await getYieldSummary({
        c,
        gatewayAddress: c.get("gatewayAddress"),
      });
      return c.json(convertBigIntsToString(data));
    } catch (error) {
      throw new Error(`Failed to get yield summary: ${error.message}`);
    }
  },
);

app.get(
  "/analytics/net-revenue/:gatewayAddress",
  validateGatewayAddress,
  cache({
    cacheControl: "max-age=60",
    cacheName: "vetro-api",
  }),
  async function (c) {
    try {
      const data = await getNetRevenue({
        c,
        gatewayAddress: c.get("gatewayAddress"),
      });
      return c.json(convertBigIntsToString(data));
    } catch (error) {
      throw new Error(`Failed to get net revenue: ${error.message}`);
    }
  },
);

app.get(
  "/analytics/tvl-history/:gatewayAddress/:period",
  validateGatewayAddress,
  validateParam("period", vaultHistoryValidPeriods),
  cache({
    cacheControl: "max-age=300",
    cacheName: "vetro-api",
  }),
  async function (c) {
    try {
      const gatewayAddress = c.get("gatewayAddress");
      const period = c.req.param("period");
      const data = await getTvlHistory({
        c,
        gatewayAddress,
        period,
        portalApiUrl: c.env.PORTAL_API_URL,
        subgraph: getVetroAppSubgraph(c.env),
      });
      return c.json(data);
    } catch (error) {
      throw new Error(`Failed to get TVL history: ${error.message}`);
    }
  },
);

// Cheap, local check on the market id shape. Kept ahead of `cache()` so
// malformed ids are rejected without a cache lookup or a network call.
function validateMarketIdFormat(c: Context, next: Next) {
  const marketId = c.req.param("marketId")?.toLowerCase();
  if (!marketId || !/^0x[a-f0-9]{64}$/.test(marketId)) {
    return c.json({ error: "Malformed market id" }, 400);
  }
  return next();
}

// Expensive check: confirms the market exists and is supported via a Morpho
// API call. Placed *after* `cache()` so it only runs on a cache miss, not on
// every cached request.
async function validateMarketIdSupported(c: Context, next: Next) {
  try {
    const marketId = c.req.param("marketId")?.toLowerCase();
    if (!marketId) {
      return c.json({ error: "Malformed market id" }, 400);
    }
    const isValid = await borrow.validateMarketId({ marketId });
    if (!isValid) {
      return c.json({ error: "Unsupported market" }, 404);
    }
    return next();
  } catch (error) {
    return c.json({ error: `Invalid market id: ${error.message}` }, 404);
  }
}

app.get(
  "/borrow/:marketId/apr-history/:period",
  validateMarketIdFormat,
  validateParam("period", borrow.validPeriods),
  cache({
    cacheControl: "max-age=3600",
    cacheName: "vetro-api",
  }),
  validateMarketIdSupported,
  async function (c) {
    try {
      const marketId = c.req.param("marketId").toLowerCase();
      const period = c.req.param("period");
      const data = await borrow.getAprHistory({ marketId, period });
      return c.json(data);
    } catch (error) {
      throw new Error(`Failed to get APR history: ${error.message}`);
    }
  },
);

app.get(
  "/borrow/:marketId/collateral-assets",
  validateMarketIdFormat,
  cache({
    cacheControl: "max-age=300",
    cacheName: "vetro-api",
  }),
  validateMarketIdSupported,
  async function (c) {
    try {
      const marketId = c.req.param("marketId").toLowerCase();
      const collateralAssets = await borrow.getCollateralAssets(marketId);
      return c.json(collateralAssets);
    } catch (error) {
      throw new Error(`Failed to get collateral assets: ${error.message}`);
    }
  },
);

app.get(
  "/hemi-earn/cost-basis/:address",
  validateAddress,
  cache({
    cacheControl: "max-age=30",
    cacheName: "vetro-api",
  }),
  async function (c) {
    try {
      const costBasis = await getHemiEarnCostBasis({
        address: c.req.param("address"),
        indexer: getHemiEarnIndexer(c.env),
        rpcUrl: c.env.CUSTOM_RPC_URL_HEMI,
      });
      return c.json({ costBasis });
    } catch (error) {
      if (error instanceof UpstreamGraphQLError) {
        throw error;
      }
      throw new Error(`Failed to get Hemi Earn cost basis: ${error.message}`);
    }
  },
);

app.get(
  "/hemi-earn/requests/:address",
  validateAddress,
  cache({
    cacheControl: "max-age=10",
    cacheName: "vetro-api",
  }),
  async function (c) {
    try {
      const requests = await getHemiEarnRequests({
        address: c.req.param("address"),
        indexer: getHemiEarnIndexer(c.env),
      });
      return c.json({ requests });
    } catch (error) {
      if (error instanceof UpstreamGraphQLError) {
        throw error;
      }
      throw new Error(`Failed to get Hemi Earn requests: ${error.message}`);
    }
  },
);

const includesLowTvl = (c: Context) => c.req.query("includeLowTvl") === "true";

const includesRanges = (c: Context) => c.req.query("includeRanges") === "true";

const readLiquidityPools = async function (c: Context<{ Bindings: Env }>) {
  const poolsPromise = Promise.allSettled(
    venues.map((venue) =>
      readWarmedTask({ c, item: venue, task: liquidityVenuePoolsTask }),
    ),
  ).then(function (results) {
    throwIfAllRejected(results);
    const nowSeconds = Math.floor(Date.now() / 1000);
    return fulfilledValues(results).flatMap((cached) =>
      freshVenuePools({ cached, nowSeconds }),
    );
  });
  const [pools, sourceResults] = await Promise.all([
    poolsPromise,
    Promise.allSettled([
      readWarmedTask({ c, task: liquidityCampaignGaugesTask }),
      readWarmedTask({
        c,
        task: {
          ...liquidityMerklRewardsTask,
          async produce() {
            const requestPools = await poolsPromise;
            if (requestPools.length === 0) {
              throw new Error("No DEX pools to read Merkl rewards for");
            }
            return withTimeout(
              getMerklRewards({
                nowSeconds: Math.floor(Date.now() / 1000),
                pools: requestPools,
              }),
            );
          },
        },
      }),
      readWarmedTask({ c, task: liquidityStrategiesTask }),
    ]),
  ]);
  sourceResults.forEach(function (result) {
    if (result.status === "rejected") {
      Sentry.captureException(result.reason);
      c.header("Cache-Control", "no-store");
    }
  });
  const nowSeconds = Math.floor(Date.now() / 1000);
  const sources = {
    campaignGauges: valueOrEmpty(sourceResults[0]),
    merklRewards: valueOrEmpty(sourceResults[1]),
    strategies: valueOrEmpty(sourceResults[2]),
  };
  return pools.map((pool) => addIncentives({ nowSeconds, pool, sources }));
};

app.get(
  "/liquidity/pools",
  validateQueryParams({
    includeLowTvl: ["true", "false"],
    includeRanges: ["true", "false"],
  }),
  cache({
    cacheControl: "max-age=60",
    cacheName: "vetro-api",
    keyGenerator: (c) =>
      `${new URL(c.req.url).origin}${c.req.path}?includeLowTvl=${includesLowTvl(c)}&includeRanges=${includesRanges(c)}`,
  }),
  async function (c) {
    try {
      const pools = await readLiquidityPools(c);
      const poolRows = includesRanges(c)
        ? pools
        : pools.filter((pool) => !pool.range);
      return c.json(
        includesLowTvl(c) ? poolRows : excludeLowTvlPools(poolRows),
      );
    } catch (error) {
      throw new Error(`Failed to get DEX pools: ${error.message}`);
    }
  },
);

app.get(
  "/variable-stake/cost-basis/:address",
  validateAddress,
  cache({
    cacheControl: "max-age=10",
    cacheName: "vetro-api",
  }),
  async function (c) {
    try {
      const address = c.req.param("address") as `0x${string}`;
      const data = await variableStake.getCostBasis({
        address,
        subgraph: getVetroAppSubgraph(c.env),
      });
      return c.json(convertBigIntsToString(data));
    } catch (error) {
      throw new Error(`Failed to get cost basis: ${error.message}`);
    }
  },
);

app.get(
  "/variable-stake/apy",
  cache({
    cacheControl: "max-age=60",
    cacheName: "vetro-api",
  }),
  async function (c) {
    try {
      const data = await variableStake.getApyByVault({
        readApy: (stakingVaultAddress) =>
          readWarmedTask({
            c,
            item: stakingVaultAddress,
            task: apyTask,
          }),
      });
      return c.json(data);
    } catch (error) {
      throw new Error(`Failed to get APY: ${error.message}`);
    }
  },
);

app.get(
  "/variable-stake/rewards/:address",
  validateAddress,
  cache({
    cacheControl: "max-age=15, stale-while-revalidate=45",
    cacheName: "vetro-api",
  }),
  async function (c) {
    try {
      const address = c.req.param("address") as `0x${string}`;
      const vaultOpportunities: Record<Address, string | undefined> = {
        [sVetBtcAddress]: c.env.MERKL_OPPORTUNITY_SVETBTC,
        [sVusdAddress]: c.env.MERKL_OPPORTUNITY_SVUSD,
      };
      const data = await variableStake.getUserRewards({
        address,
        vaultOpportunities,
      });
      return c.json(data);
    } catch (error) {
      throw new Error(`Failed to get user rewards: ${error.message}`);
    }
  },
);

app.get(
  "/variable-stake/exit-queue/:gatewayAddress",
  validateGatewayAddress,
  cache({
    cacheControl: "max-age=300",
    cacheName: "vetro-api",
  }),
  async function (c) {
    try {
      const gatewayAddress = c.get("gatewayAddress");
      const rpcUrl = c.env.CUSTOM_RPC_URL_MAINNET;
      const data = await variableStake.getExitTicketQueueSize({
        gatewayAddress,
        rpcUrl,
        subgraph: getVetroAppSubgraph(c.env),
      });
      return c.json(convertBigIntsToString(data));
    } catch (error) {
      console.log(error.stack);
      throw new Error(`Failed to get exit queue data: ${error.message}`);
    }
  },
);

app.get(
  "/variable-stake/composition/:stakingVaultAddress",
  validateStakingVaultAddress,
  cache({
    cacheControl: "max-age=60",
    cacheName: "vetro-api",
  }),
  async function (c) {
    try {
      const stakingVaultAddress = c.get("stakingVaultAddress");
      const data = await getVaultComposition({
        c,
        stakingVaultAddress,
      });
      return c.json(convertBigIntsToString(data));
    } catch (error) {
      throw new Error(`Failed to get vault composition: ${error.message}`);
    }
  },
);

app.get(
  "/variable-stake/share-value-history/:stakingVaultAddress/:period",
  validateStakingVaultAddress,
  validateParam("period", vaultHistoryValidPeriods),
  cache({
    cacheControl: "max-age=300",
    cacheName: "vetro-api",
  }),
  async function (c) {
    try {
      const stakingVaultAddress = c.get("stakingVaultAddress");
      const period = c.req.param("period");
      const data = await getShareValueHistory({
        period,
        rpcUrl: c.env.CUSTOM_RPC_URL_MAINNET,
        stakingVaultAddress,
        subgraph: getVetroAppSubgraph(c.env),
      });
      return c.json(data);
    } catch (error) {
      throw new Error(`Failed to get share value history: ${error.message}`);
    }
  },
);

app.get(
  "/variable-stake/apy-history/:stakingVaultAddress/:period",
  validateStakingVaultAddress,
  validateParam("period", vaultHistoryValidPeriods),
  cache({
    cacheControl: "max-age=300",
    cacheName: "vetro-api",
  }),
  async function (c) {
    try {
      const stakingVaultAddress = c.get("stakingVaultAddress");
      const period = c.req.param("period");
      const data = await getApyHistory({
        c,
        period,
        stakingVaultAddress,
        subgraph: getVetroAppSubgraph(c.env),
      });
      return c.json(data);
    } catch (error) {
      throw new Error(`Failed to get APY history: ${error.message}`);
    }
  },
);

app.get(
  "/variable-stake/total-deposits-history/:stakingVaultAddress/:period",
  validateStakingVaultAddress,
  validateParam("period", vaultHistoryValidPeriods),
  cache({
    cacheControl: "max-age=300",
    cacheName: "vetro-api",
  }),
  async function (c) {
    try {
      const stakingVaultAddress = c.get("stakingVaultAddress");
      const period = c.req.param("period");
      const data = await getTotalDepositsHistory({
        period,
        rpcUrl: c.env.CUSTOM_RPC_URL_MAINNET,
        stakingVaultAddress,
        subgraph: getVetroAppSubgraph(c.env),
      });
      return c.json(data);
    } catch (error) {
      throw new Error(`Failed to get total deposits history: ${error.message}`);
    }
  },
);

app.get(
  "/variable-stake/exit-tickets/:address",
  validateAddress,
  cache({
    cacheControl: "max-age=15, stale-while-revalidate=45",
    cacheName: "vetro-api",
  }),
  async function (c) {
    try {
      const address = c.req.param("address") as `0x${string}`;
      const data = await variableStake.getUserExitTickets({
        address,
        subgraph: getVetroAppSubgraph(c.env),
      });
      return c.json(data);
    } catch (error) {
      throw new Error(`Failed to get exit tickets: ${error.message}`);
    }
  },
);

app.get(
  "/ve-vetro/:address",
  validateAddress,
  cache({
    cacheControl: "max-age=10",
    cacheName: "vetro-api",
  }),
  async function (c) {
    try {
      const data = await getVeVetro({
        address: c.req.param("address"),
        subgraph: getVeVetroSubgraph(c.env),
      });
      return c.json(data);
    } catch (error) {
      if (error instanceof UpstreamGraphQLError) {
        throw error;
      }
      throw new Error(`Failed to get veVETRO claims: ${error.message}`);
    }
  },
);

app.get("/hemi-earn/terms", function (c) {
  // Do not cache to force accepting the latest terms version.
  c.header("Cache-Control", "no-store");
  return c.json(getTermsSigningData(getCurrentTerms(c.env)));
});

app.get(
  "/hemi-earn/terms/acceptance/:address",
  validateAddress,
  async function (c) {
    const account = checksumAddress(c.req.param("address") as Address);
    const acceptance = await getAcceptance({ account, db: c.env.DB });
    c.header("Cache-Control", "no-store");
    if (!acceptance) {
      return c.json({ error: "Not Found" }, 404);
    }
    return c.json({ acceptedVersion: acceptance.termsVersion });
  },
);

// The body is four short fields; anything larger is not a valid request.
const maxAcceptanceBodyBytes = 2048;

app.post(
  "/hemi-earn/terms/acceptance",
  bodyLimit({
    maxSize: maxAcceptanceBodyBytes,
    onError: (c) => c.json({ error: "Request too large" }, 413),
  }),
  async function (c) {
    c.header("Cache-Control", "no-store");

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid request body" }, 400);
    }
    const request = parseAcceptanceRequest(body);
    if (!request) {
      return c.json({ error: "Invalid request body" }, 400);
    }

    const terms = getCurrentTerms(c.env);
    if (request.termsVersion !== terms.termsVersion) {
      return c.json({ error: "Outdated terms version" }, 409);
    }
    const now = Math.floor(Date.now() / 1000);
    if (!isIssuedAtInWindow({ issuedAt: request.issuedAt, now })) {
      return c.json({ error: "issuedAt is out of range" }, 422);
    }
    if (!(await verifyAcceptanceSignature({ request, terms }))) {
      return c.json({ error: "Invalid signature" }, 401);
    }

    await saveAcceptance({ db: c.env.DB, now, request, terms });
    return c.json({ acceptedVersion: terms.termsVersion });
  },
);

app.post(
  "/contact",
  bodyLimit({
    maxSize: maxRequestBytes,
    onError: (c) => c.json({ error: "Request too large" }, 413),
  }),
  validateContactForm,
  verifyTurnstile,
  async function (c) {
    const { category, email, message } = c.get("contactForm");
    await sendContactEmail({
      category,
      email,
      env: c.env,
      message,
    });
    // The confirmation to the submitter is best-effort: a failure here must not
    // fail the request, since the support notification already went out.
    try {
      await sendContactConfirmation({ category, email, env: c.env });
    } catch (error) {
      Sentry.captureException(error);
    }
    return c.body(null, 204);
  },
);

app.notFound((c) => c.json({ error: "Not Found" }, 404));

app.onError(function (error, c) {
  Sentry.captureException(error);
  if (error instanceof UpstreamGraphQLError) {
    console.warn("Upstream GraphQL error:", error.message);
    return c.json({ error: "Bad Gateway" }, 502);
  }
  console.error("Internal Server Error:", error.message);
  return c.json({ error: "Internal Server Error" }, 500);
});

const handler = Object.assign(app, {
  async scheduled(event: ScheduledController, env: Env) {
    await warmScheduled({
      cron: event.cron,
      env,
      kv: env.CACHE_KV,
      tasks: warmTasks,
    });
  },
}) satisfies ExportedHandler<Env>;

export default Sentry.withSentry(
  (env: Env) => ({
    dataCollection: {
      cookies: false,
      databaseQueryData: false,
      genAI: { inputs: false, outputs: false },
      graphQL: { document: false, variables: false },
      httpBodies: [],
      httpHeaders: { deny: ["forwarded", "-ip", "remote-", "via", "-user"] },
      queues: false,
      urlQueryParams: { deny: ["forwarded", "-ip", "remote-", "via", "-user"] },
      userInfo: false,
    },
    dsn: env.SENTRY_DSN,
    environment: "production",
    integrations: [
      Sentry.consoleLoggingIntegration({ levels: ["error", "info", "warn"] }),
    ],
  }),
  handler,
);
