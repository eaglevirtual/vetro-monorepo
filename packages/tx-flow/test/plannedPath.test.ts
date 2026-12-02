import { describe, expect, it } from "vitest";

import { defineFlow } from "../src/defineFlow.ts";
import { plannedPath } from "../src/plannedPath.ts";
import type { FlowSnapshot, StepContext, Visit } from "../src/types.ts";

import { createReceipt, createSnapshot, hashA } from "./fixtures.ts";

const send = async () => hashA;
const validate = (input: object) => (input ? undefined : "No input");

const linear = defineFlow({
  initial: "approve",
  steps: {
    approve: { kind: "tx", next: "deposit", send },
    deposit: { kind: "tx", next: "stake", send },
    stake: { kind: "tx", send },
  },
  type: "linear",
  validate,
});

const branch = defineFlow({
  initial: "mode",
  steps: {
    approve: { kind: "tx", next: "redeem", send },
    mode: {
      before: async ({ visit }: StepContext<object>) =>
        visit === 0 ? ("instant" as const) : ("queued" as const),
      kind: "tx",
      next: (_ctx, { data }) => (data === "instant" ? "approve" : "redeem"),
      send,
      skip: () => true,
    },
    redeem: { kind: "tx", send },
  },
  type: "branch",
  validate,
});

const loop = defineFlow({
  initial: "claim",
  steps: {
    check: { kind: "tx", next: "claim", send },
    claim: { kind: "tx", next: "check", send },
  },
  type: "loop",
  validate,
});

const succeeded: Visit["state"] = {
  hash: hashA,
  receipt: createReceipt(),
  status: "succeeded",
};

const withPath = (snapshot: FlowSnapshot, path: Visit[]): FlowSnapshot =>
  snapshot.status === "succeeded"
    ? { ...snapshot, path }
    : { ...snapshot, current: path.at(-1)!.key, path };

describe("plannedPath", function () {
  it("plans the static steps of a linear flow before step 2 starts", function () {
    const snapshot = withPath(
      createSnapshot({ initial: "approve", input: {} }),
      [
        { key: "approve#0", kind: "tx", state: succeeded, stepId: "approve" },
        {
          key: "deposit#0",
          kind: "tx",
          state: { status: "idle" },
          stepId: "deposit",
        },
      ],
    );
    expect(plannedPath(linear, snapshot)).toEqual([
      { stepId: "approve", visit: snapshot.path[0] },
      { stepId: "deposit", visit: snapshot.path[1] },
      { stepId: "stake" },
    ]);
  });

  it("plans the full linear flow at the start", function () {
    const snapshot = createSnapshot({ initial: "approve", input: {} });
    expect(plannedPath(linear, snapshot).map((step) => step.stepId)).toEqual([
      "approve",
      "deposit",
      "stake",
    ]);
  });

  it("stops at a function next before the branch is known", function () {
    const snapshot = createSnapshot({ initial: "mode", input: {} });
    expect(plannedPath(branch, snapshot)).toEqual([
      { stepId: "mode", visit: snapshot.path[0] },
    ]);
  });

  it("plans the chosen branch after the step that branches", function () {
    const snapshot = withPath(createSnapshot({ initial: "mode", input: {} }), [
      {
        key: "mode#0",
        kind: "tx",
        state: { status: "skipped" },
        stepId: "mode",
      },
      {
        key: "approve#0",
        kind: "tx",
        state: { status: "idle" },
        stepId: "approve",
      },
    ]);
    expect(plannedPath(branch, snapshot).map((step) => step.stepId)).toEqual([
      "mode",
      "approve",
      "redeem",
    ]);
  });

  it("returns only the visits when the flow succeeded", function () {
    const running = withPath(createSnapshot({ initial: "mode", input: {} }), [
      {
        key: "mode#0",
        kind: "tx",
        state: { status: "skipped" },
        stepId: "mode",
      },
      { key: "redeem#0", kind: "tx", state: succeeded, stepId: "redeem" },
    ]);
    const { account, chainId, flowId, input, path, results, type } = running;
    const snapshot: FlowSnapshot = {
      account,
      chainId,
      flowId,
      input,
      path,
      results,
      status: "succeeded",
      type,
    };
    expect(plannedPath(branch, snapshot).map((step) => step.stepId)).toEqual([
      "mode",
      "redeem",
    ]);
  });

  it("stops a static loop at a step that the plan already contains", function () {
    const snapshot = withPath(createSnapshot({ initial: "claim", input: {} }), [
      { key: "claim#0", kind: "tx", state: succeeded, stepId: "claim" },
      { key: "check#0", kind: "tx", state: succeeded, stepId: "check" },
      {
        key: "claim#1",
        kind: "tx",
        state: { status: "idle" },
        stepId: "claim",
      },
    ]);
    expect(plannedPath(loop, snapshot).map((step) => step.stepId)).toEqual([
      "claim",
      "check",
      "claim",
    ]);
  });

  it("plans a static loop one time from the start", function () {
    const snapshot = createSnapshot({ initial: "claim", input: {} });
    expect(plannedPath(loop, snapshot).map((step) => step.stepId)).toEqual([
      "claim",
      "check",
    ]);
  });
});
