# @vetro-protocol/hemi-earn

Vetro Protocol Hemi Earn actions for viem clients. Hemi Earn lets a user on Hemi stake in a Vetro staking vault on Ethereum. The Router on Hemi takes the request, and the Agent on Ethereum fulfills it. LayerZero carries the messages and the tokens between the two chains.

## Installation

```sh
pnpm add @vetro-protocol/hemi-earn viem
```

## Overview

- The Router is on Hemi, at `hemiEarnRouterAddress`. Router actions use this address by default. Each one accepts an optional `address` to use a different Router.
- The Agent is on Ethereum, at `hemiEarnAgentAddress`. Agent actions do not use it by default: pass it, or the address that `getAgentAddress` reads from the Router, as `address`.
- A deposit or a redeem is a request. `requestDeposit` and `requestRedeem` quote the LayerZero fee, approve the token if necessary, and send the request with the fee as `msg.value`. If the native balance is less than the fee, they stop before the approval. If an approval occurs, they quote the fee again and check the native balance again before they send the request. `requestDeposit` and `requestRedeem` set `automatic` to `true`. Thus when the Agent fulfills or cancels the request, the Router sends the tokens to the receiver. If that transfer fails, the Router emits `AutoFinalizationFailed`. Then the user calls `claimDeposit` or `claimRedeem` for a fulfilled request, or `recoverDeposit` or `recoverRedeem` for a cancelled one. A request encoded with `automatic: false` always needs these calls.
- `cancelRequest`, `retryRequest` and `claimUnstake` make the Agent send tokens back to Hemi. The Agent adds the `msg.value` of the call to the fee that it stored with the request, so these actions take no fee param. Each one reads the stored request, quotes the fee of the send right before it, and sends only the shortfall: the quote minus the stored fee, or nothing if the stored fee covers it. If the native balance is less than the shortfall, the action stops before it sends. It fails validation when it finds no request.
- `hemiEarnVaults` and `hemiEarnLinks` hold the off-chain data that Hemi Earn frontends show for Vetro vaults.

## Usage

```ts
import { requestDeposit } from "@vetro-protocol/hemi-earn/actions";
import { createWalletClient, custom } from "viem";
import { hemi } from "viem/chains";

const walletClient = createWalletClient({
  account: "0x...",
  chain: hemi,
  transport: custom(window.ethereum),
});

const { emitter, promise } = requestDeposit(walletClient, {
  amount: 1_000_000_000_000_000_000n,
  asset: "0x...", // pegged token on Hemi
  callbackFee: 0n,
  operator: "0x...",
  receiver: "0x...",
  sharesOutMin: 0n,
});

emitter.on("user-signed-deposit", (hash) => console.log("tx hash:", hash));
emitter.on("deposit-transaction-succeeded", (receipt) =>
  console.log("requested:", receipt),
);

await promise;
```

## API

- Public actions (reads), exported from `/actions`:
  - `getAgentAddress(client, { address? })` — the Agent address on Ethereum. The Router stores it as its LayerZero peer.
  - `getAssetData(client, { address?, asset })` — Router data for `asset`: `enabled`, `remoteAsset`, `remoteShare` (the Ethereum staking vault) and `share`.
  - `getFailedRequest(client, { address, requestId })` — Agent data for a failed request: `amountIn`, `msg`, `nativeFee` and `tokenIn`.
  - `getRequest(client, { address?, requestId })` — a Router request: `amountOutMin`, `asset`, `assets`, `automatic`, `kind`, `operator`, `receiver`, `share`, `shares` and `status`.
  - `getUnstakeRequest(client, { address, requestId })` — an Agent unstake request in cooldown: `amountOutMin`, `asset`, `claimableAt`, `nativeFee`, `operator`, `share`, `shares` and `unstakingRequestId`.
  - `quoteDeposit(client, { address?, asset, assets, callbackFee })` — the native fee for `requestDeposit`.
  - `quoteDepositFulfillment(client, { address, remoteShare })` — the native fee that the Agent needs to send a deposit fulfillment back to Hemi. Pass `remoteShare` from `getAssetData`. Use the result as `callbackFee`.
  - `quoteRedeem(client, { address?, asset, callbackFee, isInstant, shares })` — the native fee for `requestRedeem`.
  - `quoteRedeemFulfillment(client, { address, remoteAsset })` — the native fee that the Agent needs to send a redeem fulfillment back to Hemi. Pass `remoteAsset` from `getAssetData`. Use the result as `callbackFee`.
  - `resolveIsInstant(client, { address, caller })` — whether a redeem from the staking vault at `address` skips the cooldown. It is `true` when the cooldown is disabled or `caller` is on the instant-withdraw whitelist. Read it on Ethereum and pass it as `isInstant`.
- Wallet actions (writes), exported from `/actions`. Each returns `{ emitter, promise }`. Each one sends the transaction from the account of the wallet client. If the wallet client has no account, the action fails validation:
  - `requestDeposit(walletClient, { address?, amount, approvalAmount?, asset, callbackFee, operator, receiver, sharesOutMin })` — Router `requestDeposit`. `sharesOutMin` is the minimum of pegged tokens that the gateway mints on Ethereum. Pass `0n` for no minimum. It fails validation when `getAssetData` returns `enabled: false`.
  - `requestRedeem(walletClient, { address?, approvalAmount?, asset, assetsOutMin, callbackFee, isInstant, operator, receiver, shares })` — Router `requestRedeem`. `assetsOutMin` is the minimum of whitelisted tokens that the gateway redeem gives on Ethereum. Pass `0n` for no minimum. It reads the share token from the Router with `getAssetData`, and fails validation when `enabled` is `false`.
  - `claimDeposit`, `claimRedeem`, `recoverDeposit`, `recoverRedeem`, `cancelRedeem` — `(walletClient, { address?, requestId })`. Router writes. `cancelRedeem` calls Router `cancel`. Only the request operator can call it.
  - `cancelRequest`, `retryRequest`, `claimUnstake` — `(walletClient, { address, requestId })`. Agent writes on Ethereum: `cancel`, `retry` and `claimUnstake`. Each one quotes its own fee (see Overview) and emits `pre-quote`, `quote-succeeded` and `quote-failed` like the Router writes. `claimUnstake` quotes the redeemed asset of the unstake request, and fails validation until the latest block reaches `claimableAt`. `cancelRequest` quotes the `tokenIn` of a failed request, or else the `share` of an unstake request in cooldown. It fails validation unless the wallet account is the operator of the request or a keeper. `retryRequest` decodes the message of the failed request. It quotes the `remoteShare` for a deposit. For a redeem it reads the live instant state with `resolveIsInstant`, as the Agent does. If that differs from the `isInstant` flag of the message, the Agent cancels and sends the shares back, so it quotes the shares. If it matches, it quotes the `tokenOut` for an instant redeem. A cooldown redeem sends no tokens back, so it quotes nothing and sends no value.
- Calldata encoders, exported from `/actions`. Each returns the calldata of one write and sends nothing:
  - `encodeClaimDeposit({ requestId })`, `encodeClaimRedeem({ requestId })`, `encodeRecoverDeposit({ requestId })`, `encodeRecoverRedeem({ requestId })`.
  - `encodeRequestDeposit({ amount, asset, automatic?, callbackFee, operator, receiver, sharesOutMin })`. Unlike `requestDeposit`, it does not approve the token.
  - `encodeRequestRedeem({ asset, assetsOutMin, automatic?, callbackFee, isInstant, operator, receiver, shares })`. Unlike `requestRedeem`, it does not approve the share token.
- ABIs: `hemiEarnRouterAbi` and `hemiEarnAgentAbi`.
- Constants: `hemiEarnRouterAddress`, the Router on Hemi, and `hemiEarnAgentAddress`, the Agent on Ethereum.
- Hemi Earn metadata:
  - `hemiEarnVaults` — ordered `HemiEarnVault[]`; frontends offer the vaults that are not delisted, in this order. Each entry has `address` (Ethereum staking vault), `apyIncludesFees` (whether the Vetro API APY is net of fees), `curators?` (brand names of the curators running the vault's live strategies; only if different from the operator), `delisted` (whether the vault is delisted; a delisted entry is never removed from the list, so frontends keep its metadata while holders withdraw from it), `feeScheduleUrl` (Vetro-hosted page with the vault's fees), `operator` (full legal name) and `typicalTransferTime` (seconds; how long a cross-chain transfer usually takes, in either direction).
  - `hemiEarnLinks` — URLs of pages hosted by Vetro: `privacyPolicyUrl`, `supportUrl` and `termsOfUseUrl`.
- Country lists, exported from `/restrictions` so a consumer such as a worker doesn't load the rest of the package. Both are ISO 3166-1 alpha-2 codes:
  - `restrictedCountries` — the geo-restricted countries: the EU 27 member states, the EEA (Norway, Iceland, Liechtenstein), the US, Canada and the UK.
  - `sanctionedCountries` — the sanctioned countries.
- Types: `CancelRedeemEvents`, `CancelRequestEvents`, `ClaimDepositEvents`, `ClaimRedeemEvents`, `ClaimUnstakeEvents`, `HemiEarnVault`, `RecoverDepositEvents`, `RecoverRedeemEvents`, `RequestDepositEvents`, `RequestKind`, `RequestRedeemEvents`, `RequestStatus`, `RetryRequestEvents`.
