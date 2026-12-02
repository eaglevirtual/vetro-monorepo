import { createPublicClient, createWalletClient, custom } from "viem";
import { foundry } from "viem/chains";
import { describe, expect, it, vi } from "vitest";

import { defineFlow } from "../src/defineFlow.ts";
import { engine } from "../src/engine.ts";
import { FlowAbandonedError, FlowPausedError } from "../src/errors.ts";
import { toEvents } from "../src/events.ts";
import { waitForOutcome } from "../src/outcome.ts";
import type {
  Change,
  FlowSnapshot,
  StepContext,
  StepState,
  TxStepState,
} from "../src/types.ts";

import {
  account,
  createReceipt,
  createSnapshot,
  createTransaction,
  hashA,
  hashB,
} from "./fixtures.ts";

const transport = custom(
  {
    async request({ method }: { method: string }) {
      if (method === "eth_chainId") {
        return "0x7a69";
      }
      throw new Error(`No ${method}`);
    },
  },
  { retryCount: 0 },
);
const walletClient = createWalletClient({ account, chain: foundry, transport });
const publicClient = createPublicClient({ chain: foundry, transport });

type Input = { n: number };
const validate = (input: Input) => (input.n > 0 ? undefined : "No input");

const withVisit = function (
  state: TxStepState,
  results: Record<string, unknown> = {},
): FlowSnapshot {
  const snapshot = createSnapshot({ initial: "approve", input: {} });
  return {
    ...snapshot,
    path: [{ key: "approve#0", kind: "tx", state, stepId: "approve" }],
    results,
  };
};

const stepChange = (
  from: StepState["status"],
  to: StepState["status"],
): Change => ({ from, key: "approve#0", kind: "step", stepId: "approve", to });

const receipt = createReceipt({ hash: hashB });
const error = new Error("x");

describe("toEvents", function () {
  it.each<[string, TxStepState, StepState["status"], unknown[][]]>([
    ["signing", { status: "signing" }, "preparing", [["pre-approve"]]],
    [
      "pending after signing",
      { hash: hashA, history: [], since: 1, status: "pending" },
      "signing",
      [["user-signed-approve", hashA]],
    ],
    [
      "pending after a recheck",
      { hash: hashA, history: [], since: 1, status: "pending" },
      "lost",
      [],
    ],
    [
      "rejected",
      { error, status: "rejected" },
      "signing",
      [["user-signing-approve-error", error], ["approve-settled"]],
    ],
    [
      "failed to sign",
      { error, phase: "sign", status: "failed" },
      "signing",
      [["user-signing-approve-error", error], ["approve-settled"]],
    ],
    [
      "failed to prepare",
      { error, phase: "prepare", status: "failed" },
      "preparing",
      [["approve-failed", error], ["approve-settled"]],
    ],
    [
      "succeeded after pending",
      { hash: hashB, receipt, status: "succeeded" },
      "pending",
      [["approve-transaction-succeeded", receipt], ["approve-settled"]],
    ],
    [
      "reverted",
      { hash: hashB, receipt, status: "reverted" },
      "pending",
      [["approve-transaction-reverted", receipt], ["approve-settled"]],
    ],
    [
      "cancelled",
      { hash: hashA, receipt, status: "cancelled" },
      "pending",
      [["approve-transaction-cancelled", receipt], ["approve-settled"]],
    ],
    [
      "replaced",
      {
        hash: hashA,
        receipt,
        status: "replaced",
        transaction: createTransaction(hashB),
      },
      "pending",
      [
        ["approve-transaction-replaced", receipt, createTransaction(hashB)],
        ["approve-settled"],
      ],
    ],
    [
      "lost",
      { error, hash: hashA, status: "lost" },
      "pending",
      [["approve-transaction-lost", error], ["approve-settled"]],
    ],
    ["preparing", { status: "preparing" }, "idle", []],
  ])("maps %s", function (_name, state, from, expected) {
    expect(toEvents(withVisit(state), stepChange(from, state.status))).toEqual(
      expected,
    );
  });

  it("sends the data of before with the skipped event", function () {
    expect(
      toEvents(
        withVisit({ status: "skipped" }, { approve: { allowance: 7n } }),
        stepChange("preparing", "skipped"),
      ),
    ).toEqual([["approve-skipped", { allowance: 7n }], ["approve-settled"]]);
  });

  it("maps a speed up to the new and the previous hash", function () {
    const snapshot = withVisit({
      hash: hashB,
      history: [{ hash: hashA, replacedAt: 1 }],
      since: 1,
      status: "pending",
    });
    const update = (reason: "repriced" | "seen"): Change => ({
      key: "approve#0",
      kind: "update",
      reason,
      stepId: "approve",
    });
    expect(toEvents(snapshot, update("repriced"))).toEqual([
      ["approve-transaction-repriced", hashB, hashA],
    ]);
    expect(toEvents(snapshot, update("seen"))).toEqual([]);
  });

  it.each<[FlowSnapshot["status"], unknown[][]]>([
    ["succeeded", [["flow-succeeded"]]],
    ["paused", [["flow-paused"]]],
    ["abandoned", [["flow-abandoned"]]],
    ["running", []],
  ])("maps the flow status %s", function (to, expected) {
    expect(
      toEvents(withVisit({ status: "idle" }), {
        from: "running",
        kind: "flow",
        to,
      }),
    ).toEqual(expected);
  });
});

describe("flow events and waitForOutcome", function () {
  const createFlow = function (before: (ctx: StepContext<Input>) => unknown) {
    const definition = defineFlow({
      initial: "approve",
      steps: {
        approve: {
          before: async (ctx: StepContext<Input>) => ({
            ready: Boolean(await before(ctx)),
          }),
          kind: "tx",
          next: "deposit",
          send: async () => hashA,
          skip: (_ctx, data) => data.ready,
        },
        deposit: { kind: "tx", send: async () => hashA, skip: () => true },
      },
      type: "t",
      validate,
    });
    return engine.start(definition, {
      clients: {
        public: { [foundry.id]: publicClient },
        wallet: { [foundry.id]: walletClient },
      },
      flowId: "f",
      input: { n: 1 },
    });
  };

  it("emits the events of each step in order and resolves on success", async function () {
    const flow = createFlow(() => true);
    const events: unknown[][] = [];
    flow
      .on("approve-skipped", (data) => events.push(["approve-skipped", data]))
      .on("approve-settled", () => events.push(["approve-settled"]))
      .on("deposit-settled", () => events.push(["deposit-settled"]))
      .on("flow-succeeded", () => events.push(["flow-succeeded"]));
    const final = await waitForOutcome(flow);
    expect(final.status).toBe("succeeded");
    expect(events).toEqual([
      ["approve-skipped", { ready: true }],
      ["approve-settled"],
      ["deposit-settled"],
      ["flow-succeeded"],
    ]);
  });

  it("stops calling a listener after off", async function () {
    const flow = createFlow(() => true);
    const listener = vi.fn();
    flow.on("approve-settled", listener).off("approve-settled", listener);
    await waitForOutcome(flow);
    expect(listener).not.toHaveBeenCalled();
  });

  it("rejects with FlowPausedError when a step pauses, and resolves after a retry succeeds", async function () {
    let calls = 0;
    const flow = createFlow(function () {
      calls++;
      if (calls === 1) {
        throw new Error("rpc down");
      }
      return true;
    });
    const failed = vi.fn();
    flow.on("approve-failed", failed);
    const first = waitForOutcome(flow);
    await expect(first).rejects.toBeInstanceOf(FlowPausedError);
    await expect(first).rejects.toMatchObject({
      cause: new Error("rpc down"),
      flowId: "f",
      status: "failed",
      stepId: "approve",
    });
    expect(failed).toHaveBeenCalledExactlyOnceWith(new Error("rpc down"));
    expect(flow.send({ type: "retry" })).toBe(true);
    await expect(waitForOutcome(flow)).resolves.toMatchObject({
      status: "succeeded",
    });
    expect(calls).toBe(2);
  });

  it("rejects at once for a paused flow, and with FlowAbandonedError after abandon", async function () {
    const flow = createFlow(function () {
      throw new Error("rpc down");
    });
    await expect(waitForOutcome(flow)).rejects.toBeInstanceOf(FlowPausedError);
    await expect(waitForOutcome(flow)).rejects.toBeInstanceOf(FlowPausedError);
    flow.send({ type: "abandon" });
    await expect(waitForOutcome(flow)).rejects.toEqual(
      new FlowAbandonedError({ flowId: "f" }),
    );
  });
});
