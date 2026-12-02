# @vetro-protocol/target-yield-earn

Vetro Protocol target-yield earning vault actions for viem clients. The vault is an epoch-based ERC-7540 async vault over a pegged token (`VUSDx` over `VUSD` being the first instance): each epoch is a fixed term carrying a target yield, not a guaranteed return.

## Installation

```sh
npm add @vetro-protocol/target-yield-earn viem
```

## Overview

- Deposits and redemptions are asynchronous following ERC-7540.
- The vault runs in epochs. Each epoch is a term with its own target APR, a max deposit cap, and an exit window at its end during which redeem requests are accepted. `getEpochId` returns the current epoch (`0n` when none has started yet).
- The APR is a target, not a promise. It's set per epoch before that epoch starts and applies only to that term — nothing commits the vault to it beyond the current epoch — and the owner can terminate the vault once an epoch ends, after which yield stops accruing for good.
- A request is either pending (`getPendingDepositRequest`) or claimable (`getClaimableDepositRequest`), never both. A new deposit request or a redeem request claims a claimable one first.
- Targets the whitelisted target-yield vaults, exported as `vusdxAddress` and the combined `targetYieldVaultAddresses` list (also from the `/addresses` subpath).
- `minEpochDurationSeconds`, `minExitWindowSeconds` and `maxExitWindowSeconds` mirror the vault's hardcoded values. They're exported as seconds.

## Usage

```ts
import {
  getCancelableDepositRequest,
  getCancelableRedeemRequest,
  getCanEntry,
  getClaimableDepositRequest,
  getClaimableRedeemRequest,
  getEntryGate,
  getEpoch,
  getEpochId,
  getMaxMint,
  getMaxRequestDeposit,
  getMaxRequestRedeem,
  getPendingDepositRequest,
  getPendingRedeemRequest,
} from "@vetro-protocol/target-yield-earn/actions";
import { createPublicClient, http } from "viem";
import { hemi } from "viem/chains";

const publicClient = createPublicClient({ chain: hemi, transport: http() });

const vaultAddress = "0x...";

// Current epoch, or 0n if the vault hasn't started one yet.
const epochId = await getEpochId(publicClient, { address: vaultAddress });

// Full epoch: rate, deposit cap and windows as absolute timestamps.
const epoch = await getEpoch(publicClient, { address: vaultAddress, epochId });

// The vault's entry gate. The zero address when the vault has no entry gate.
const entryGate = await getEntryGate(publicClient, { address: vaultAddress });

// Whether the entry gate lets this owner request a deposit into the vault.
const canEntry = await getCanEntry(publicClient, {
  address: entryGate,
  owner: "0x...",
  vault: vaultAddress,
});

// Max amount of assets this owner can still request for deposit.
const maxAssets = await getMaxRequestDeposit(publicClient, {
  address: vaultAddress,
  controller: "0x...",
  owner: "0x...",
});

// Max amount of shares this owner can still request for redemption.
const maxShares = await getMaxRequestRedeem(publicClient, {
  address: vaultAddress,
  controller: "0x...",
  owner: "0x...",
});

// Assets requested for deposit that the keeper hasn't fulfilled yet.
const pendingAssets = await getPendingDepositRequest(publicClient, {
  address: vaultAddress,
  controller: "0x...",
});

// Assets of a pending deposit request that the controller can cancel now.
const cancelableAssets = await getCancelableDepositRequest(publicClient, {
  address: vaultAddress,
  controller: "0x...",
});

// Assets of a fulfilled deposit request, ready to claim.
const claimableAssets = await getClaimableDepositRequest(publicClient, {
  address: vaultAddress,
  controller: "0x...",
});

// Shares the controller gets when it claims. 0n while the vault is shut down.
const claimableShares = await getMaxMint(publicClient, {
  address: vaultAddress,
  controller: "0x...",
});

// Shares requested for redemption that the keeper hasn't fulfilled yet.
const pendingShares = await getPendingRedeemRequest(publicClient, {
  address: vaultAddress,
  controller: "0x...",
});

// Shares of a pending redeem request that the controller can cancel now.
const cancelableShares = await getCancelableRedeemRequest(publicClient, {
  address: vaultAddress,
  controller: "0x...",
});

// Shares of a fulfilled redeem request, ready to claim.
const claimableRedeemShares = await getClaimableRedeemRequest(publicClient, {
  address: vaultAddress,
  controller: "0x...",
});
```

## API

- `getEpochPhase({ epoch, now })` — derives the vault phase and window flags from time. Pass the `getEpoch` result as `epoch`, or `null` when no epoch has started (`getEpochId` returns `0n`). `now` is a Unix timestamp in seconds as a bigint. The phase is `no-epoch` for `null`, `active` during `[start, end)`, and `limbo` before the epoch start or at/after the epoch end. `isInEntryWindow`, `isInExitWindow` and `isAccruing` use half-open windows and can overlap.
- `getEpochActions({ epochPhase, isPaused, isShutdown, isTerminated })` — derives request and cancellation gates from the epoch phase and vault switches. Pausing blocks deposits only. Shutdown blocks deposit and redeem requests but not redeem cancellation. Termination disables deposits and allows redeem requests at any time while not shut down.

- Public actions (reads):
  - `getCancelableDepositRequest(client, { address, controller })` — assets in the controller's deposit request that `cancelDepositRequest` can refund now. `0n` when there is no request or the request is fulfilled. A request from the current epoch is cancelable only during the entry window. A request from an earlier epoch is always cancelable until fulfillment.
  - `getCancelableRedeemRequest(client, { address, controller })` — shares in the controller's redeem request that `cancelRedeemRequest` can return now. `0n` when there is no request, when the request is fulfilled, outside the exit window, or when the request is from an earlier epoch.
  - `getCanEntry(client, { address, owner, vault })` — whether the entry gate at `address` lets the owner request a deposit into the vault. It returns the gate's `canEntry(vault, owner)`. To get the address, call `getEntryGate` first and pass its result as `address`. It throws when `address` is the zero address, so do not call it for a vault without an entry gate. When the result is `false`, `getMaxRequestDeposit` returns `0n`.
  - `getClaimableDepositRequest(client, { address, controller })` — assets in a fulfilled deposit request that the controller can claim.
  - `getClaimableRedeemRequest(client, { address, controller })` — shares in a fulfilled redeem request that the controller can claim.
  - `getEntryGate(client, { address })` — the address of the vault's entry gate. The zero address when the vault has no entry gate. Then no owner is blocked by an entry gate.
  - `getEpoch(client, { address, epochId })` — an epoch's `start`, `end`, `rate`, `maxDeposits` (the deposit cap), `deposits` (the assets requested so far) and its `entryWindow`, `accrualInterval` and `exitWindow` as `{ end, start }` absolute timestamps.
  - `getEpochId(client, { address })` — the current epoch id, `0n` when no epoch has started.
  - `getIsOperator(client, { address, controller, operator })` — whether the controller approved `operator` to manage its requests. An operator can request, cancel and claim on behalf of the controller.
  - `getIsPaused(client, { address })` — whether the keeper paused the vault. Pausing blocks new deposit requests only.
  - `getIsShutdown(client, { address })` — whether the owner shut the vault down. Shutdown blocks every request and claim, but not cancellations. Reversible.
  - `getIsTerminated(client, { address })` — whether the vault was permanently wound down. Once terminated, no new epochs or deposits. Redeem requests are accepted at any time, and they are claimable right away.
  - `getMaxMint(client, { address, controller })` — the shares a claim of the controller's fulfilled deposit request mints. `0n` while the vault is shut down, because claims revert then.
  - `getMaxRequestDeposit(client, { address, controller, owner })` — the assets the owner can still request for deposit, capped by the epoch's remaining deposit capacity. `0n` whenever a deposit request would revert — outside the entry window, while paused, shutdown or terminated, when the owner has no entry access, or when the controller has a pending request from an earlier epoch.
  - `getMaxRequestRedeem(client, { address, controller, owner })` — the shares the owner can still request for redemption. `0n` whenever a redeem request would revert — outside the exit window, while shutdown, or when a redeem batch from an earlier epoch is still pending and the vault hasn't terminated. A terminated vault accepts redeem requests at any time, also after the maturity.
  - `getPendingDepositRequest(client, { address, controller })` — assets in an unfulfilled deposit request.
  - `getPendingRedeemRequest(client, { address, controller })` — shares in an unfulfilled redeem request.
  - `getRate(client, { address, epochId })` — the fixed rate an epoch pays during its accrual interval, WAD-scaled per annum. It returns the same value at any time, so use it (or `getEpoch`) to show the rate.
- Wallet actions (writes), exported from `/actions` only. All of them return `{ emitter, promise }`:
  - `cancelDepositRequest(walletClient, { address, controller })` — cancels the controller's unfulfilled deposit request. The vault sends the assets back to the controller. A request from the current epoch can be cancelled only during the entry window. Allowed only while `getCancelableDepositRequest` is above `0n`. A request from an earlier epoch can be cancelled at any time before fulfillment. The account must be the controller or its operator.
  - `cancelRedeemRequest(walletClient, { address, controller })` — cancels the controller's unfulfilled redeem request. The vault sends the escrowed shares back to the controller. Allowed only while `getCancelableRedeemRequest` is above `0n`, that is, during the exit window of the epoch of the request. The account must be the controller or its operator.
  - Both cancel actions are specific to VUSDx. ERC-8416 does not define them.
  - `claimDeposit(walletClient, { address, assets, controller, receiver? })` — claims the controller's fulfilled deposit request with the ERC-7540 `deposit(assets, receiver, controller)`, which mints the shares to `receiver`. `receiver` defaults to `controller`. Pass `maxUint256` as `assets` to claim the full claimable amount. The claim goes by assets, not shares, because a claim by shares (`mint`) can leave dust in the request.
  - `claimRedeem(walletClient, { address, controller, receiver?, shares })` — claims the controller's fulfilled redeem request with the ERC-7540 `redeem(shares, receiver, controller)`, which sends the assets to `receiver`. `receiver` defaults to `controller`. Pass `maxUint256` as `shares` to claim the full claimable amount. The claim goes by shares, not assets, because a claim by assets (`withdraw`) can leave dust in the request. The claim reverts while the vault is shut down. It works the same in a terminated vault.
  - `encodeCancelDepositRequest({ address, controller })`, `encodeCancelRedeemRequest({ address, controller })`, `encodeClaimDeposit({ address, assets, controller, receiver? })`, `encodeClaimRedeem({ address, controller, receiver?, shares })`, `encodeRequestDeposit({ assets, controller, owner })` and `encodeRequestRedeem({ controller, owner, shares })` — return the calldata for the call without sending anything. Unlike `requestDeposit`, `encodeRequestDeposit` requires `owner`.
  - `requestDeposit(walletClient, { address, approveAmount?, assets, controller, owner? })` — requests a deposit. `owner` defaults to the wallet client's account. Before sending, it checks that the vault is not paused or shut down, the account is the owner or its operator, the request does not exceed `getMaxRequestDeposit`, and the owner has enough of the vault's asset. It reads the pegged token from the vault's `asset()` and approves it first if the owner's allowance is lower than `assets`. `approveAmount` defaults to `assets`. These are preflight checks; on-chain state can change before the transaction is mined.
  - `requestRedeem(walletClient, { address, controller, owner, shares })` — requests a redemption. The vault takes the owner's shares into escrow until the keeper fulfills the request. In a terminated vault, the vault burns the shares at once and the assets are claimable right away. When `controller` is the `owner`, `shares` can include the controller's claimable deposit shares, because the vault claims them first.
- `targetYieldEarnPublicActions()` — viem extension factory that wires the public actions onto a client via `.extend()`.
- `targetYieldEarnVaultAbi` — the minimal ABI subset used by the package.
- Constants: `maxExitWindowSeconds`, `minEpochDurationSeconds`, `minExitWindowSeconds`, `targetYieldVaultAddresses`, `vusdxAddress`.
