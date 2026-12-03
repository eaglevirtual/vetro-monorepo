import type { Hash } from "viem";
import { describe, it } from "vitest";

import { defineFlow } from "../src/defineFlow.ts";
import type { engine } from "../src/engine.ts";
import { waitForOutcome } from "../src/outcome.ts";
import { createFlowStore } from "../src/store.ts";
import type {
  FlowClients,
  FlowDefinition,
  FlowSnapshot,
  RunningFlow,
  StepContext,
  TxStepState,
  Visit,
} from "../src/types.ts";

declare const readAllowance: (owner: string) => Promise<bigint>;
declare const sendTx: (amount: bigint) => Promise<Hash>;

type Input = {
  amountIn: bigint;
  approveAmount: bigint;
  stake?: { vault: string };
};
type Ctx = StepContext<Input>;

const checkDepositActive = async function ({ input }: Ctx) {
  if (input.amountIn === 0n) {
    throw new Error("Deposits are not active");
  }
};

const readMintedAssets = function ({ receipts }: Ctx) {
  const receipt = receipts.deposit;
  if (!receipt) {
    throw new Error("The deposit has no receipt");
  }
  return { assets: BigInt(receipt.logs.length) };
};

const validate = (input: Input) =>
  input.amountIn > 0n ? undefined : "Amount must be greater than 0";

const flow = defineFlow({
  initial: "approve",
  steps: {
    approve: {
      before: async ({ account, input }: Ctx) => ({
        allowance: await readAllowance(account),
        want: input.amountIn,
      }),
      kind: "tx",
      next: "deposit",
      send: ({ input }, { allowance }) =>
        sendTx(input.approveAmount + allowance),
      skip: ({ input }, { allowance }) => allowance >= input.amountIn,
    },
    deposit: {
      before: checkDepositActive,
      kind: "tx",
      next: ({ input }) => (input.stake ? "stake" : "done"),
      send: ({ input }) => sendTx(input.amountIn),
    },
    mode: {
      before: async ({ account }: Ctx) =>
        account.length > 3 ? ("instant" as const) : ("queued" as const),
      kind: "tx",
      next: (_ctx, { data }) => (data === "instant" ? "approve" : "deposit"),
      send: ({ input }) => sendTx(input.amountIn),
      skip: () => true,
    },
    plain: { kind: "tx", send: ({ input }) => sendTx(input.amountIn) },
    stake: {
      before: readMintedAssets,
      kind: "tx",
      next: ({ results }, { data }) =>
        (results.approve?.allowance ?? 0n) > data.assets ? "done" : "stake",
      send({ results }, { assets }) {
        // @ts-expect-error mode is a literal union, not "x"
        const mode: "x" | undefined = results.mode;
        return sendTx(assets + BigInt(mode?.length ?? 0));
      },
    },
  },
  type: "gateway.deposit",
  validate: (input: Input) =>
    input.amountIn > 0n ? undefined : "Amount must be greater than 0",
});

type Results = typeof flow extends FlowDefinition<never, infer R> ? R : never;

declare const snapshot: FlowSnapshot<keyof Results & string, Input, Results>;
declare const state: TxStepState;
declare const runningFlow: ReturnType<typeof engine.start<Input, Results>>;
declare const signTerms: (amount: bigint) => Promise<`0x${string}`>;
declare const clients: FlowClients;

describe("types", function () {
  it("infers the data of each step from its before", function () {
    const approveData: Results["approve"] = { allowance: 1n, want: 1n };
    void approveData;
    // @ts-expect-error allowance is a bigint
    const wrongApproveData: Results["approve"] = { allowance: "1" };
    void wrongApproveData;
    const mode: Results["mode"] = "instant";
    void mode;
    // @ts-expect-error mode is "instant" or "queued"
    const wrongMode: Results["mode"] = "other";
    void wrongMode;
    const stakeData: Results["stake"] = { assets: 1n };
    void stakeData;
    const ids: "approve" | "deposit" | "mode" | "plain" | "stake" =
      flow.initial;
    void ids;
    const typedInput: bigint = snapshot.input.amountIn;
    void typedInput;
    const typedAllowance: bigint | undefined =
      snapshot.results.approve?.allowance;
    void typedAllowance;
    // @ts-expect-error results of a step have the type of its before
    const wrongAllowance: string | undefined =
      snapshot.results.approve?.allowance;
    void wrongAllowance;
  });

  it("refuses unknown step ids and data of the wrong type", function () {
    defineFlow({
      initial: "a",
      steps: {
        a: {
          before: async ({ input }: Ctx) => input.amountIn,
          kind: "tx",
          // @ts-expect-error "b" is not a step
          next: "b",
          send: (_ctx, amount) => sendTx(amount),
        },
      },
      type: "x",
      validate,
    });

    defineFlow({
      initial: "a",
      steps: {
        a: {
          before: async ({ input }: Ctx) => ({ n: input.amountIn }),
          kind: "tx",
          // @ts-expect-error a function next returns an unknown id
          next: (_ctx, { data }) => (data.n > 1n ? "a" : "zzz"),
          // @ts-expect-error data has no m
          send: (_ctx, data) => sendTx(data.m),
        },
        // @ts-expect-error a step needs send
        b: {},
      },
      type: "x",
      validate,
    });

    defineFlow({
      initial: "a",
      steps: {
        a: {
          before: async ({ input }) => ({ n: input }),
          kind: "tx",
          // @ts-expect-error an unannotated producer gives unknown data
          send: (_ctx, data) => sendTx(data.n),
        },
      },
      type: "x",
      validate,
    });
  });

  it("types the snapshot with the step ids", function () {
    if (snapshot.status === "running") {
      const current: `${"approve" | "deposit" | "mode" | "plain" | "stake"}#${number}` =
        snapshot.current;
      void current;
      // @ts-expect-error "borrow" is not a step of this flow
      const wrong: `borrow#${number}` = snapshot.current;
      void wrong;
    }

    const visit = snapshot.path[0]!;
    const stepId: "approve" | "deposit" | "mode" | "plain" | "stake" =
      visit.stepId;
    void stepId;
    // @ts-expect-error "borrow" is not a step of this flow
    const borrow: "borrow" = visit.stepId;
    void borrow;
  });

  it("narrows a step state by its status", function () {
    if (state.status === "pending") {
      const hash: Hash = state.hash;
      void hash;
    }
    // @ts-expect-error a state that is not narrowed to pending has no hash
    void state.hash;
    if (state.status === "signing") {
      // @ts-expect-error a signing state has no hash
      void state.hash;
    }
  });

  it("types the running flow, its events and its outcome", function () {
    const startedAmount: bigint = runningFlow.getSnapshot().input.amountIn;
    void startedAmount;
    const stakedAssets: bigint | undefined =
      runningFlow.getSnapshot().results.stake?.assets;
    runningFlow.on("change", function (_snapshot, change) {
      if (change.kind === "step") {
        const id: "approve" | "deposit" | "mode" | "plain" | "stake" =
          change.stepId;
        void id;
      }
    });
    void stakedAssets;
    const anyFlows: RunningFlow[] = [runningFlow];
    void anyFlows;
    // @ts-expect-error the input of the flow has a type
    const wrongAmount: string = runningFlow.getSnapshot().input.amountIn;
    void wrongAmount;

    const emitter = runningFlow;
    emitter
      .on("approve-skipped", function (data) {
        const allowance: bigint = data.allowance;
        void allowance;
      })
      .on("user-signed-deposit", function (hash) {
        const signed: `0x${string}` = hash;
        void signed;
      })
      .on("stake-transaction-succeeded", function (receipt) {
        void receipt.status;
      })
      .on("flow-succeeded", () => undefined);
    // @ts-expect-error "borrow" is not a step of this flow
    emitter.on("borrow-settled", () => undefined);
    // @ts-expect-error the data of approve has no assets
    emitter.on("approve-skipped", (data) => data.assets);
    // @ts-expect-error a settled event has no argument
    emitter.on("deposit-settled", (value: string) => value);

    const outcome: Promise<bigint> = waitForOutcome(runningFlow).then(
      (final) => final.input.amountIn,
    );
    void outcome;
  });

  it("types sign and gate steps", function () {
    const signThenGate = defineFlow({
      initial: "terms",
      steps: {
        claim: {
          kind: "tx",
          next: "deliver",
          send: ({ signatures }) =>
            sendTx(BigInt(signatures.terms?.length ?? 0)),
        },
        deliver: {
          before: ({ input }: Ctx) => ({ fromBlock: input.amountIn }),
          kind: "gate",
          next: (_ctx, { data }) => (data.fromBlock > 0n ? "done" : "claim"),
        },
        terms: {
          before: ({ input }: Ctx) => input.amountIn,
          kind: "sign",
          next(_ctx, { data, signature }) {
            const amount: bigint = data;
            void amount;
            void signature;
            return "claim";
          },
          sign: (_ctx, amount) => signTerms(amount),
        },
      },
      type: "sign-then-wait",
      validate,
    });
    void signThenGate;

    defineFlow({
      initial: "a",
      steps: {
        // @ts-expect-error a gate step sends no transaction
        a: { kind: "gate", send: () => sendTx(1n) },
      },
      type: "x",
      validate,
    });

    defineFlow({
      initial: "a",
      steps: {
        // @ts-expect-error a sign step returns a signature, not a hash
        a: { kind: "sign", send: () => sendTx(1n) },
      },
      type: "x",
      validate,
    });

    const pending = {
      hash: "0x" as Hash,
      history: [],
      since: 0,
      status: "pending" as const,
    };
    // @ts-expect-error a gate step has no transaction, so it is never pending
    const gateVisit: Visit = {
      key: "deliver#0",
      kind: "gate",
      state: pending,
      stepId: "deliver",
    };
    void gateVisit;

    const signVisit: Visit = {
      key: "terms#0",
      kind: "sign",
      state: { signature: "0x", status: "signed" },
      stepId: "terms",
    };
    void signVisit;
  });

  it("starts a flow of a store by its type", function () {
    const store = createFlowStore({
      definitions: [flow],
      key: "k",
      storage: undefined,
    });
    const input = { amountIn: 1n, approveAmount: 1n };
    const meta = { label: "Deposit" };
    const { flow: started } = store.start("gateway.deposit", {
      clients,
      from: "deposit",
      input,
      meta,
    });
    const amount: bigint = started.getSnapshot().input.amountIn;
    void amount;
    // @ts-expect-error the store has no flow of this type
    store.start("borrow", { clients, input, meta });
    store.start("gateway.deposit", {
      clients,
      // @ts-expect-error the input of the flow has a type
      input: { amountIn: "1" },
      meta,
    });
    store.start("gateway.deposit", {
      clients,
      // @ts-expect-error from is a step id of the flow
      from: "borrow",
      input,
      meta,
    });
  });

  it("gives no dispose on a flow of the store", function () {
    const store = createFlowStore({
      definitions: [flow],
      key: "k",
      storage: undefined,
    });
    const { flow: started } = store.start("gateway.deposit", {
      clients,
      input: { amountIn: 1n, approveAmount: 1n },
      meta: undefined,
    });
    // @ts-expect-error the store disposes a flow only on remove
    void started.dispose;
    // @ts-expect-error the store disposes a flow only on remove
    void store.get("id")?.flow.dispose;
  });
});
