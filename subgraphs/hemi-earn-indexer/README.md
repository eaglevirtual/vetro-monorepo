# hemi-earn-indexer

A multichain [Envio HyperIndex](https://docs.envio.dev) indexer for the Hemi Earn cross-chain request flow.

## What it indexes

A deposit or a redeem is a request that uses contracts on two chains:

| Chain          | Contract     | Role                                                                          |
| -------------- | ------------ | ----------------------------------------------------------------------------- |
| Hemi (`43111`) | `Router`     | Creates the `requestId`, emits `*Requested`, tracks the lifecycle.            |
| Hemi (`43111`) | `ShareToken` | Share OFTs. Their `Transfer` events feed the fair-market-value (FMV) pricing. |
| Ethereum (`1`) | `Agent`      | Stakes and unstakes, emits `*Processed` with the amounts.                     |

All events have the same `requestId`. The `requestId` is the `Request` entity id, thus each event updates the same entity. The first event that the indexer gets, from either chain, creates a partial entity. The subsequent events add their fields to it (see `src/mappings/eventHandlers.ts`). Envio processes the events of the two chains in no fixed order, so the handlers guard `status`. It never goes back to an earlier status.

The `Request` entity (see `schema.graphql`) has:

- The parties and the asset: `initiator`, `receiver`, `asset`, `kind`.
- The amounts: `amountIn`, `amountOut`, `sharesMinted`, and `stakedAmount`. `stakedAmount` is the pegged amount that a deposit staked, and it is the cost basis of the earned value. `sharesMinted` is the amount of shares that the Agent minted for a deposit. The share OFT trims it to a multiple of its shared decimals before the receiver gets it, and `amountOut` takes the trimmed amount. The ratio `amountOut ÷ sharesMinted` scales `stakedAmount` down to the value that the receiver got.
- The lifecycle `status`, and the timestamp and transaction hash of each step.

### Fair-market-value data

Two more entities support the FMV cost basis of share tokens that a wallet gets without a deposit (see `schema.graphql`):

- **`ShareTransfer`**: wallet-to-wallet share OFT transfers on Hemi. The handler skips mints, burns, and the transfers to and from the Router.
- **`RateSnapshot`**: the share-to-asset rate (`rateNumerator`/`rateDenominator`) of each processed deposit and redeem, with its `blockNumber` and `logIndex` to order rates that share a timestamp. It gives an approximate vault `convertToAssets` value at a past timestamp, without a read on the other chain.

### `initiator`

The indexer reads the initiator from the `caller` param of the Router `*Requested` events. `caller` is the `msg.sender` of the request, so it is the wallet that made the request, also when the wallet is a Safe or an ERC-4337 smart account. It is not the transaction sender (`tx.from`), which for these wallets is an owner, a relayer, or a bundler.

### Addresses

The indexer stores all addresses in lowercase.

## Prerequisites

- **Node** (the version in the repo `.nvmrc`) and **pnpm**.
- **Docker**. Envio runs a local Postgres and Hasura (GraphQL) in Docker. The Envio CLI manages these containers.
- The dependencies: run `pnpm install` from the repo root.
- **An Envio API token** for HyperSync, to run the indexer. Get a free token at <https://envio.dev/app/api-tokens>. Then run `cp .env.example .env` and set `ENVIO_API_TOKEN` in `.env`.

## RPCs

The indexer reads Ethereum from HyperSync, and Hemi from an RPC. These optional env variables set the RPC URLs:

- `ENVIO_RPC_URL_ETH`: the Ethereum fallback RPC. Envio uses it only when HyperSync stops in real-time indexing. The default is `https://ethereum.reth.rs/rpc`.
- `ENVIO_RPC_URL_HEMI`: the Hemi sync RPC. If omitted, it defaults to `https://rpc.hemi.network/rpc`, which is also the fallback RPC. Envio uses the fallback RPC when the sync RPC stalls.

To set an RPC, set the URL in `.env`.

## Commands

Run these commands from this folder (`subgraphs/hemi-earn-indexer`):

```sh
pnpm dev       # run the indexer locally (codegen → Docker → migrate → index)
pnpm dev -r    # clear the local database and index again from the start block
pnpm stop      # stop the local containers and delete the local database
pnpm codegen   # make the types from config.yaml and schema.graphql (no Docker)
pnpm test      # run the handler tests
```

When the indexer runs, use the GraphQL console to see the data:

- Console: <http://localhost:8080> (default admin secret `testing`)
- Endpoint: `http://localhost:8080/v1/graphql`

## Tests

`pnpm test` runs the handlers in memory with the Envio test indexer. It does not need Docker, a token, or network access.

## Deployment

Envio deploys the indexer on each merge to `master`, also when the indexer did not change. Envio keeps up to 3 live instances of the indexer, and each instance costs more indexing time. For this reason, deployments on merge to `master` are disabled by default. The goal is to keep only one live instance, the production instance, between deployments.

To deploy a change to the indexer:

1. In the [Envio project settings](https://envio.dev/app/vetro-protocol/vetro-monorepo/~/settings), enable deployments on push to `master`.
2. Merge the change to `master`.
3. When Envio starts the new instance, disable deployments on push to `master` again.
4. Wait for the new instance to index again.
5. Promote the new instance to production.
6. Make sure that the new instance works correctly.
7. Remove the old instance.
