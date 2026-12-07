import type { Hash, Hex, Transaction, TransactionReceipt } from "viem";

import type { Change, FlowSnapshot, StepState } from "./types.ts";

type Ids<Results> = keyof Results & string;

export type FlowEvents<Results> = {
  [K in Ids<Results> as `pre-${K}`]: [];
} & {
  [K in Ids<Results> as `${K}-skipped`]: [data: Results[K]];
} & {
  [K in Ids<Results> as `user-signed-${K}`]: [hash: Hash];
} & {
  [K in Ids<Results> as `user-signing-${K}-error`]: [error: Error];
} & {
  [K in Ids<Results> as `${K}-transaction-repriced`]: [
    hash: Hash,
    previousHash: Hash,
  ];
} & {} & {
  [K in Ids<Results> as `${K}-transaction-succeeded`]: [
    receipt: TransactionReceipt,
  ];
} & {
  [K in Ids<Results> as `${K}-transaction-reverted`]: [
    receipt: TransactionReceipt,
  ];
} & {
  [K in Ids<Results> as `${K}-transaction-cancelled`]: [
    receipt: TransactionReceipt,
  ];
} & {
  [K in Ids<Results> as `${K}-transaction-replaced`]: [
    receipt: TransactionReceipt,
    transaction: Transaction,
  ];
} & {
  [K in Ids<Results> as `${K}-transaction-lost`]: [error: Error];
} & {
  [K in Ids<Results> as `${K}-signed`]: [signature: Hex];
} & {
  [K in Ids<Results> as `${K}-waiting`]: [];
} & {
  [K in Ids<Results> as `${K}-completed`]: [];
} & {
  [K in Ids<Results> as `${K}-failed`]: [error: Error];
} & {
  [K in Ids<Results> as `${K}-settled`]: [];
} & {
  "flow-abandoned": [];
  "flow-disposed": [];
  "flow-paused": [];
  "flow-succeeded": [];
  "flow-waiting": [];
  "unexpected-error": [error: Error];
};

type Listener<Events, E extends keyof Events> = (
  ...args: Events[E] & unknown[]
) => void;

// The listener methods of an emitter. A flow has them, but not `emit`, so only
// the engine sends its events.
export type FlowEmitter<Events> = {
  off<E extends keyof Events>(
    event: E,
    listener: Listener<Events, E>,
  ): FlowEmitter<Events>;
  on<E extends keyof Events>(
    event: E,
    listener: Listener<Events, E>,
  ): FlowEmitter<Events>;
};

type Emitted = [name: string, ...args: unknown[]];

const stepEvents = function ({
  from,
  results,
  state,
  stepId,
}: {
  from: StepState["status"];
  results: Record<string, unknown>;
  state: StepState;
  stepId: string;
}): Emitted[] {
  const settled: Emitted = [`${stepId}-settled`];
  switch (state.status) {
    case "signing":
      return [[`pre-${stepId}`]];
    case "skipped":
      return [[`${stepId}-skipped`, results[stepId]], settled];
    case "pending":
      return from === "signing" ? [[`user-signed-${stepId}`, state.hash]] : [];
    case "rejected":
      return [[`user-signing-${stepId}-error`, state.error], settled];
    case "failed":
      return [
        state.phase === "sign"
          ? [`user-signing-${stepId}-error`, state.error]
          : [`${stepId}-failed`, state.error],
        settled,
      ];
    case "succeeded":
      return [[`${stepId}-transaction-succeeded`, state.receipt], settled];
    case "reverted":
      return [[`${stepId}-transaction-reverted`, state.receipt], settled];
    case "cancelled":
      return [[`${stepId}-transaction-cancelled`, state.receipt], settled];
    case "replaced":
      return [
        [`${stepId}-transaction-replaced`, state.receipt, state.transaction],
        settled,
      ];
    case "lost":
      return [[`${stepId}-transaction-lost`, state.error], settled];
    case "signed":
      return [[`${stepId}-signed`, state.signature], settled];
    case "waiting":
      return [[`${stepId}-waiting`]];
    case "completed":
      return [[`${stepId}-completed`], settled];
    default:
      return [];
  }
};

const flowEvents: Partial<Record<FlowSnapshot["status"], Emitted>> = {
  abandoned: ["flow-abandoned"],
  paused: ["flow-paused"],
  succeeded: ["flow-succeeded"],
  waiting: ["flow-waiting"],
};

export const toEvents = function (
  snapshot: FlowSnapshot,
  change: Change,
): Emitted[] {
  if (change.kind === "flow") {
    const event = flowEvents[change.to];
    return event ? [event] : [];
  }
  const visit = snapshot.path.find((v) => v.key === change.key);
  if (!visit) {
    return [];
  }
  const { state } = visit;
  if (change.kind === "update") {
    if (state.status !== "pending") {
      return [];
    }
    const previous = state.history.at(-1);
    if (change.reason === "repriced" && previous) {
      return [
        [`${change.stepId}-transaction-repriced`, state.hash, previous.hash],
      ];
    }
    return [];
  }
  return stepEvents({
    from: change.from,
    results: snapshot.results,
    state,
    stepId: change.stepId,
  });
};
