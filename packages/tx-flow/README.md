# @vetro-protocol/tx-flow

Run a flow of wallet transactions with viem. A flow is a set of steps: transactions, signatures, and gates where the flow waits for the app. The engine runs the steps one at a time, tracks each transaction to its receipt, and saves a JSON snapshot, so a reload can resume the flow.

[STATES.md](./STATES.md) shows the status of a flow and of each step, and the changes between them.

## Installation

> [!NOTE]
> The package is not published yet. It will be published after it is tested with more flows. These steps show the installation after that.

```sh
pnpm add @vetro-protocol/tx-flow viem
```

## Example: approve, then deposit

```ts
import {
  checkDeposit,
  deposit,
  type DepositParams,
  validateDeposit,
} from "@vetro-protocol/gateway/actions";
import {
  createFlowStore,
  defineFlow,
  type StepContext,
  waitForOutcome,
} from "@vetro-protocol/tx-flow";
import { allowance, approve } from "viem-erc20/actions";

type Input = DepositParams & { approveAmount: bigint };
type Ctx = StepContext<Input>;

const readAllowance = async ({
  account,
  chainId,
  input,
  publicClients,
}: Ctx) => ({
  allowance: await allowance(publicClients[chainId], {
    address: input.tokenIn,
    owner: account,
    spender: input.address,
  }),
});

export const depositFlow = defineFlow({
  initial: "approve",
  steps: {
    approve: {
      before: readAllowance,
      kind: "tx",
      next: "deposit",
      send: ({ input, walletClient }) =>
        approve(walletClient, {
          address: input.tokenIn,
          amount: input.approveAmount,
          spender: input.address,
        }),
      skip: ({ input }, { allowance }) => allowance >= input.amountIn,
    },
    deposit: {
      async before({ chainId, input, publicClients }: Ctx) {
        const reason = await checkDeposit(publicClients[chainId], input);
        if (reason) {
          throw new Error(reason);
        }
      },
      kind: "tx",
      send: ({ input, walletClient }) => deposit(walletClient, input),
    },
  },
  type: "gateway.deposit",
  validate: (input: Input) =>
    validateDeposit(input) ??
    (input.approveAmount < input.amountIn
      ? "Approve amount must be greater than or equal to amount"
      : undefined),
});

const flows = createFlowStore({
  definitions: [depositFlow],
  key: "app:tx-flows",
  storage: localStorage,
});

const { flow } = flows.start("gateway.deposit", {
  clients: {
    public: { [mainnet.id]: publicClient },
    wallet: { [mainnet.id]: walletClient },
  },
  input,
  meta: { label: "Deposit" },
});

flow.on("deposit-transaction-succeeded", (receipt) => showToast(receipt));

// One attempt: resolves on success, rejects when the flow pauses.
// After a pause, flow.send({ type: "retry" }) runs the failed step again.
await waitForOutcome(flow);

// After a reload, when the wallet connects:
await flows.restore({ public: publicClients, wallet: walletClients });
```

## Example: a queue with a gate

A gate stops the flow with the status `waiting`, and `waitForOutcome` resolves. The app sends `continue` when the chain is ready.

```ts
const redeemFlow = defineFlow({
  initial: "request",
  steps: {
    request: {
      kind: "tx",
      next: "cooldown",
      send: ({ input, walletClient }) => requestRedeem(walletClient, input),
    },
    cooldown: { kind: "gate", next: "redeem" },
    redeem: {
      before: checkCooldownEnded,
      kind: "tx",
      send: ({ input, walletClient }) => redeem(walletClient, input),
    },
  },
  type: "gateway.queued-redeem",
  validate,
});

// The user clicks "Redeem" after the cooldown:
flow.send({ type: "continue" });

// With no saved flow (for example, on another device), start at a later step:
flows.start("gateway.queued-redeem", { clients, from: "redeem", input, meta });
```

## Example: a flow on more than one chain

A tunnel withdrawal from Hemi to Ethereum starts on Hemi, then proves and claims on Ethereum. Each step has its `chainId`, and the engine switches the wallet to it. `sendInitiate`, `sendProve` and `sendFinalize` send the transaction and return its hash.

```ts
import { hemi, mainnet } from "viem/chains";

const withdrawFlow = defineFlow({
  initial: "initiate",
  steps: {
    initiate: {
      chainId: hemi.id,
      kind: "tx",
      next: "provable",
      send: ({ input, walletClient }) => sendInitiate(walletClient, input),
    },
    provable: {
      before: readWithdrawalStatus,
      kind: "gate",
      next: "prove",
      skip: (ctx, { status }) => status === "ready-to-prove",
    },
    prove: {
      async before(ctx: Ctx) {
        await checkProvable(ctx);
        return buildProof(ctx.publicClients[hemi.id], ctx.receipts.initiate!);
      },
      chainId: mainnet.id,
      kind: "tx",
      next: "challenge",
      send: ({ walletClient }, proof) => sendProve(walletClient, proof),
    },
    challenge: {
      before: readWithdrawalStatus,
      kind: "gate",
      next: "claim",
      skip: (ctx, { status }) => status === "ready-to-finalize",
    },
    claim: {
      before: checkChallengeEnded,
      chainId: mainnet.id,
      kind: "tx",
      send: ({ input, walletClient }) => sendFinalize(walletClient, input),
    },
  },
  type: "tunnel.withdraw",
  validate,
});

flows.start("tunnel.withdraw", {
  chainId: hemi.id,
  clients: {
    public: { [hemi.id]: hemiPublicClient, [mainnet.id]: mainnetPublicClient },
    wallet: { [hemi.id]: hemiWalletClient, [mainnet.id]: mainnetWalletClient },
  },
  input,
  meta,
});
```

The app sends `continue` when the chain is ready, for example on a "Prove" click. The next `before` checks the chain again, so an early `continue` pauses the flow with no transaction.

## Steps

| Kind   | The step                                                                                                                 |
| ------ | ------------------------------------------------------------------------------------------------------------------------ |
| `tx`   | Sends a transaction with `send`, and waits for its receipt.                                                              |
| `sign` | Gets a signature with `sign`. Later steps read it in `ctx.signatures[stepId]`.                                           |
| `gate` | Waits for something outside the flow, such as a time, a relay or a proof. The flow stops until the app sends `continue`. |

| Key               | Use                                                                                                      |
| ----------------- | -------------------------------------------------------------------------------------------------------- |
| `before(ctx)`     | Reads and checks. Its value is the `data` of the other hooks, and it goes into the snapshot.             |
| `skip(ctx, data)` | `true` skips the step.                                                                                   |
| `send(ctx, data)` | `tx` only. Returns the hash. Send with `ctx.walletClient`.                                               |
| `sign(ctx, data)` | `sign` only. Returns the signature.                                                                      |
| `next`            | A step id, or `(ctx, { data, receipt }) => id \| "done"`. With no `next`, the flow ends after this step. |
| `chainId`         | The chain of the step, a number or `(input) => number`. The engine switches the wallet to it.            |

Give `before` a typed parameter (`StepContext<Input>`). TypeScript then knows the type of `data` in the other hooks, and of `results[stepId]`.

`ctx` has `account`, `chainId`, `input`, `publicClients` (by chain id), `walletClient`, `results` (the `before` data of each step), `receipts`, `signatures`, `retries` (0 on the first send) and `visit` (0 on the first visit of the step).

Flow options:

| Option        | Default    | Use                                                    |
| ------------- | ---------- | ------------------------------------------------------ |
| `maxVisits`   | 50         | The maximum number of visits of each step (for loops). |
| `lostAfterMs` | 180 000 ms | A pending transaction with no receipt becomes `lost`.  |

## Running flows

`flows.start(type, { clients, input, meta, from?, chainId? })` starts the definition of that `type`, and returns `{ flow, flowId }`. TypeScript infers the types from `definitions`, and checks `type`, `input` and `from` against them. `meta` is any JSON value (or bigints) that the app saves with the flow, for example a label. `createFlowStore` throws when two definitions have the same `type`. Give a public client for each chain of the flow, and a wallet client for each chain where it sends or signs. `start` and `restore` also check the clients at runtime. They throw when a client is missing, has no account, is on another chain than its key, or has another account.

A flow has:

- `getSnapshot()`: the current snapshot.
- `on` / `off`: typed events. The names come from the step ids, for example `user-signed-deposit`, `deposit-transaction-succeeded`, `approve-skipped`, `cooldown-waiting`, `flow-paused` and `flow-succeeded`. The `change` event comes on each change of the snapshot. `flow-succeeded` and `flow-abandoned` tell that the flow ended. `flow-disposed` comes when the store removes the flow, and `unexpected-error` comes on a defect of the engine.
- `can(command)` / `send(command)`: `{ type: "retry" | "continue" | "abandon" }`.

`waitForOutcome(flow)` waits for one attempt. It resolves on success or at a gate. It rejects with `FlowPausedError` when the flow pauses, with `FlowAbandonedError` when the flow is abandoned, with `FlowDisposedError` when the store removes the flow, and with the error of `unexpected-error`.

The store saves each change in `storage`, with one entry for each account (`<key>:<account>`). `restore(clients)` resumes the saved flows of the account of the wallet clients. `remove(flowId)` stops the flow in this tab and deletes its saved copy. Other methods: `get(flowId)`, `list()`, `onFlow(listener)` and `subscribe(listener)`.

Change the `type` of a definition when its steps or its input change, so `restore` does not resume an old snapshot with the new steps.

## Tracking

The engine tracks each transaction until its receipt, with viem `waitForTransactionReceipt`:

- **Speed up:** the step continues with the new hash.
- **Cancel in the wallet** (a transaction of 0 to the account itself, with the same nonce): the flow pauses with `cancelled`.
- **Replacement** (another transaction with the same nonce): the flow pauses with `replaced`.
- **Revert:** the flow pauses with `reverted`.
- **No receipt after `lostAfterMs`:** the flow pauses with `lost`. A retry checks the same hash again.

## Errors

The package exports `FlowDisposedError`. Check the other errors by `name`. A `FlowError` has a `code`: `wrong-chain`, `wrong-account`, `interrupted` (the page closed while the wallet was open), `empty-result`, `definition-failed`, `invalid-snapshot` or `receipt-timeout`. An error in a saved snapshot comes back as an `Error` with its `name` and `code`.

## Tests

`pnpm test` checks the types and runs all the tests:

- `test/`: the unit tests and the type tests (`types.test-d.ts`).
- `test/e2e/`: the flows on anvil. They need the `anvil` binary of Foundry.
