import type { Hash, Hex, Transaction, TransactionReceipt } from "viem";

import { FlowError, MaxVisitsError } from "./errors.ts";
import type {
  AnyDefinition,
  FlowSnapshot,
  RetryMode,
  StepKind,
  StepState,
  StepStateOf,
  StepStatus,
  Visit,
} from "./types.ts";

export type FlowEvent =
  | { key: string; type: "step.start" }
  | { data: unknown; key: string; type: "tx.skipped" }
  | { data: unknown; key: string; type: "tx.prepared" }
  | { error: Error; key: string; phase: "prepare" | "sign"; type: "tx.failed" }
  | { error: Error; key: string; type: "tx.rejected" }
  | { hash: Hash; key: string; now: number; type: "tx.signed" }
  | {
      call?: Extract<StepState, { status: "pending" }>["call"];
      key: string;
      nonce: number;
      type: "tx.seen";
    }
  | { hash: Hash; key: string; now: number; type: "tx.repriced" }
  | { key: string; receipt: TransactionReceipt; type: "tx.included" }
  | { key: string; receipt: TransactionReceipt; type: "tx.cancelled" }
  | {
      key: string;
      receipt: TransactionReceipt;
      transaction: Transaction;
      type: "tx.replaced";
    }
  | { error: Error; key: string; type: "tx.lost" }
  | { key: string; signature: Hex; type: "sign.signed" }
  | { data: unknown; key: string; now: number; type: "gate.reached" }
  | { type: "flow.continue" }
  | { type: "flow.resumed" }
  | { now: number; type: "flow.retry" }
  | { type: "flow.abandon" };

type ActiveSnapshot = Extract<FlowSnapshot, { current: string }>;
type RunningSnapshot = Extract<FlowSnapshot, { status: "running" }>;

const retryModes: Partial<Record<StepStatus, RetryMode>> = {
  cancelled: "resend",
  failed: "resend",
  lost: "recheck",
  rejected: "resend",
  replaced: "resend",
  reverted: "resend",
};

const abandonable: StepStatus[] = ["idle", "preparing"];

const activeStatuses: StepStatus[] = [
  "idle",
  "pending",
  "preparing",
  "signing",
];

// The statuses that each step kind can have. The types make each list
// complete and exact.
const statusesOf: {
  [Kind in StepKind]: Record<StepStateOf<Kind>["status"], true>;
} = {
  gate: {
    completed: true,
    failed: true,
    idle: true,
    preparing: true,
    skipped: true,
    waiting: true,
  },
  sign: {
    failed: true,
    idle: true,
    preparing: true,
    rejected: true,
    signed: true,
    signing: true,
    skipped: true,
  },
  tx: {
    cancelled: true,
    failed: true,
    idle: true,
    lost: true,
    pending: true,
    preparing: true,
    rejected: true,
    replaced: true,
    reverted: true,
    signing: true,
    skipped: true,
    succeeded: true,
  },
};

const isStatusOf = (kind: StepKind, status: StepStatus) =>
  Object.hasOwn(statusesOf[kind], status);

// The only way to change the state of a visit. A status that the kind of the
// step cannot have is a defect of the engine, so it throws.
const withVisitState = function (visit: Visit, state: StepState) {
  if (!isStatusOf(visit.kind, state.status)) {
    throw new Error(
      `A ${visit.kind} step cannot have the status "${state.status}"`,
    );
  }
  return { ...visit, state } as Visit;
};

const doneStatuses: StepStatus[] = [
  "completed",
  "signed",
  "skipped",
  "succeeded",
];

export const currentVisit = function (snapshot: ActiveSnapshot) {
  const visit = snapshot.path.findLast((v) => v.key === snapshot.current);
  if (!visit) {
    throw new Error(`Flow has no visit "${snapshot.current}"`);
  }
  return visit;
};

export const visitNumber = (key: string) => Number(key.split("#")[1]);

export const canRetry = (snapshot: FlowSnapshot) =>
  snapshot.status === "paused" && snapshot.retry !== "none";

export const canContinue = (snapshot: FlowSnapshot) =>
  snapshot.status === "waiting";

export const canAbandon = (snapshot: FlowSnapshot) =>
  snapshot.status === "paused" ||
  snapshot.status === "waiting" ||
  (snapshot.status === "running" &&
    abandonable.includes(currentVisit(snapshot).state.status));

const unabandonable: StepStatus[] = ["pending", "signing"];

const fitsCurrentStatus = function (
  snapshot: Exclude<FlowSnapshot, { status: "succeeded" }>,
  status: StepStatus,
) {
  switch (snapshot.status) {
    case "running":
      return activeStatuses.includes(status);
    case "paused":
      if (snapshot.error !== undefined) {
        return snapshot.retry === "none" && doneStatuses.includes(status);
      }
      return snapshot.retry === "none"
        ? status === "failed"
        : retryModes[status] === snapshot.retry;
    case "waiting":
      return status === "waiting";
    default:
      // An abandoned flow keeps the error of a definition that failed.
      return "error" in snapshot && snapshot.error !== undefined
        ? doneStatuses.includes(status)
        : !doneStatuses.includes(status) && !unabandonable.includes(status);
  }
};

// Throws when the statuses of a snapshot do not agree, for example a saved
// snapshot that was changed. The engine makes only snapshots that agree.
// The fields that the engine always writes for each status.
const requiredFields: Partial<Record<StepStatus, string[]>> = {
  cancelled: ["hash", "receipt"],
  failed: ["error", "phase"],
  lost: ["error", "hash"],
  pending: ["hash", "history", "since"],
  rejected: ["error"],
  replaced: ["hash", "receipt", "transaction"],
  reverted: ["hash", "receipt"],
  signed: ["signature"],
  succeeded: ["hash", "receipt"],
  waiting: ["since"],
};

const hasRequiredFields = (state: StepState) =>
  (requiredFields[state.status] ?? []).every(
    (field) => (state as Record<string, unknown>)[field] !== undefined,
  );

const invalid = (reason: string) =>
  new FlowError({
    code: "invalid-snapshot",
    message: `The snapshot is not valid: ${reason}`,
  });

const canFollow = function ({
  definition,
  from,
  to,
}: {
  definition: AnyDefinition;
  from: Visit;
  to: Visit;
}) {
  const { next } = definition.steps[from.stepId]!;
  return typeof next === "function" || next === to.stepId;
};

const checkVisit = function ({
  definition,
  isCurrent,
  number,
  previous,
  visit,
}: {
  definition: AnyDefinition;
  isCurrent: boolean;
  number: number;
  previous: Visit | undefined;
  visit: Visit;
}) {
  const step = definition.steps[visit.stepId];
  if (!step || visit.key !== `${visit.stepId}#${number}`) {
    throw invalid(`the visit "${visit.key}" is not visit ${number} of a step`);
  }
  if (visit.kind !== step.kind) {
    throw invalid(`the visit "${visit.key}" is not a ${step.kind} step`);
  }
  if (!isStatusOf(visit.kind, visit.state.status)) {
    throw invalid(
      `a ${visit.kind} step cannot have the status "${visit.state.status}"`,
    );
  }
  if (!hasRequiredFields(visit.state)) {
    throw invalid(`the state of the visit "${visit.key}" is not complete`);
  }
  if (!isCurrent && !doneStatuses.includes(visit.state.status)) {
    throw invalid(`the visit "${visit.key}" is not done`);
  }
  if (
    number > definition.maxVisits ||
    (number === definition.maxVisits && !isCurrent)
  ) {
    throw invalid(`the step "${visit.stepId}" has too many visits`);
  }
  if (previous && !canFollow({ definition, from: previous, to: visit })) {
    throw invalid(
      `the step "${previous.stepId}" cannot go to the step "${visit.stepId}"`,
    );
  }
};

const checkCurrent = function ({
  definition,
  snapshot,
}: {
  definition: AnyDefinition;
  snapshot: Exclude<FlowSnapshot, { status: "succeeded" }>;
}) {
  const last = snapshot.path.at(-1);
  if (!last || last.key !== snapshot.current) {
    throw invalid(
      `the current visit "${snapshot.current}" is not the last visit`,
    );
  }
  if (!fitsCurrentStatus(snapshot, last.state.status)) {
    throw invalid(
      `a ${snapshot.status} flow cannot have a current step with the status "${last.state.status}"`,
    );
  }
  // Only the visit that goes over maxVisits pauses with retry "none". It
  // cannot get a retry, because a retry would run the step one more time.
  const isOverLimit = visitNumber(last.key) === definition.maxVisits;
  const isLimitPause =
    snapshot.status === "paused" &&
    snapshot.retry === "none" &&
    snapshot.error === undefined;
  const isAbandonedOverLimit =
    snapshot.status === "abandoned" && last.state.status === "failed";
  if (isOverLimit ? !isLimitPause && !isAbandonedOverLimit : isLimitPause) {
    throw invalid(
      `only the visit over the limit of ${definition.maxVisits} visits can pause with retry "none"`,
    );
  }
};

// Throws when a snapshot is not one that the engine can make, for example a
// saved snapshot that was changed. A function `next` is not called, so the
// step after it is not checked.
export const assertSnapshot = function ({
  definition,
  snapshot,
}: {
  definition: AnyDefinition;
  snapshot: FlowSnapshot;
}) {
  const { path } = snapshot;
  const counts = new Map<string, number>();
  path.forEach(function (visit, index) {
    const number = counts.get(visit.stepId) ?? 0;
    counts.set(visit.stepId, number + 1);
    checkVisit({
      definition,
      isCurrent: snapshot.status !== "succeeded" && index === path.length - 1,
      number,
      previous: path[index - 1],
      visit,
    });
  });
  if (snapshot.status !== "succeeded") {
    checkCurrent({ definition, snapshot });
    return;
  }
  const last = path.at(-1);
  const next = last && definition.steps[last.stepId]!.next;
  if (!last || (typeof next === "string" && next !== "done")) {
    throw invalid("a succeeded flow must end at a step with no next step");
  }
};

const withState = <S extends ActiveSnapshot>({
  results,
  snapshot,
  state,
}: {
  results?: Record<string, unknown>;
  snapshot: S;
  state: StepState;
}): S => ({
  ...snapshot,
  path: snapshot.path.map((visit) =>
    visit.key === snapshot.current ? withVisitState(visit, state) : visit,
  ),
  results: results ?? snapshot.results,
});

const succeed = function (snapshot: RunningSnapshot): FlowSnapshot {
  const { account, chainId, flowId, input, path, results, type } = snapshot;
  return {
    account,
    chainId,
    flowId,
    input,
    path,
    results,
    status: "succeeded",
    type,
  };
};

const pause = function (snapshot: RunningSnapshot): FlowSnapshot {
  const retry = retryModes[currentVisit(snapshot).state.status];
  return retry ? { ...snapshot, retry, status: "paused" } : snapshot;
};

const goTo = function ({
  definition,
  snapshot,
  stepId,
}: {
  definition: AnyDefinition;
  snapshot: RunningSnapshot;
  stepId: string;
}): FlowSnapshot {
  const step = definition.steps[stepId];
  if (!step) {
    throw new Error(`Flow "${definition.type}" has no step "${stepId}"`);
  }
  const visits = snapshot.path.filter((visit) => visit.stepId === stepId);
  const key: Visit["key"] = `${stepId}#${visits.length}`;
  if (visits.length < definition.maxVisits) {
    return {
      ...snapshot,
      current: key,
      path: [
        ...snapshot.path,
        { key, kind: step.kind, state: { status: "idle" }, stepId },
      ],
    };
  }
  const error = new MaxVisitsError({
    maxVisits: definition.maxVisits,
    stepId,
  });
  return {
    ...snapshot,
    current: key,
    path: [
      ...snapshot.path,
      {
        key,
        kind: step.kind,
        state: { error, phase: "prepare", status: "failed" },
        stepId,
      },
    ],
    retry: "none",
    status: "paused",
  };
};

const advance = function ({
  definition,
  outcome,
  snapshot,
}: {
  definition: AnyDefinition;
  outcome: unknown;
  snapshot: RunningSnapshot;
}): FlowSnapshot {
  const { stepId } = currentVisit(snapshot);
  const next = definition.steps[stepId]!.next;
  if (next === undefined) {
    return succeed(snapshot);
  }
  let target: string;
  try {
    target =
      typeof next === "string"
        ? next
        : next(
            {
              input: snapshot.input,
              results: snapshot.results,
              visit: visitNumber(snapshot.current),
            },
            outcome,
          );
    if (target !== "done" && !definition.steps[target]) {
      throw new Error(`Flow "${definition.type}" has no step "${target}"`);
    }
  } catch (error) {
    // The step stays done with its receipt. A retry cannot help a definition
    // that fails, so only abandon is possible.
    return {
      ...snapshot,
      error: new FlowError({
        code: "definition-failed",
        message: `The next step of "${stepId}" failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      }),
      retry: "none",
      status: "paused",
    };
  }
  return target === "done"
    ? succeed(snapshot)
    : goTo({ definition, snapshot, stepId: target });
};

type FlowCommandEvent = Extract<
  FlowEvent,
  { type: "flow.abandon" | "flow.continue" | "flow.retry" }
>;

const passGate = function ({
  definition,
  snapshot,
}: {
  definition: AnyDefinition;
  snapshot: Extract<FlowSnapshot, { status: "waiting" }>;
}): FlowSnapshot {
  const { stepId } = currentVisit(snapshot);
  const { account, chainId, current, flowId, input, path, results, type } =
    snapshot;
  return advance({
    definition,
    outcome: { data: results[stepId] },
    snapshot: withState({
      snapshot: {
        account,
        chainId,
        current,
        flowId,
        input,
        path,
        results,
        status: "running",
        type,
      },
      state: { status: "completed" },
    }),
  });
};

const reduceFlowCommand = function ({
  definition,
  event,
  snapshot,
}: {
  definition: AnyDefinition;
  event: FlowCommandEvent;
  snapshot: FlowSnapshot;
}): FlowSnapshot {
  if (event.type === "flow.continue") {
    return snapshot.status === "waiting"
      ? passGate({ definition, snapshot })
      : snapshot;
  }
  if (event.type === "flow.abandon") {
    return snapshot.status !== "succeeded" && canAbandon(snapshot)
      ? { ...snapshot, status: "abandoned" }
      : snapshot;
  }
  if (snapshot.status !== "paused" || !canRetry(snapshot)) {
    return snapshot;
  }
  const state = currentVisit(snapshot).state;
  const reset: StepState =
    snapshot.retry === "recheck" && state.status === "lost"
      ? {
          call: state.call,
          hash: state.hash,
          history: [],
          nonce: state.nonce,
          since: event.now,
          status: "pending",
        }
      : { status: "idle" };
  const { account, chainId, current, flowId, input, path, results, type } =
    snapshot;
  return withState({
    snapshot: {
      account,
      chainId,
      current,
      flowId,
      input,
      path:
        snapshot.retry === "resend"
          ? path.map((visit) =>
              visit.key === current
                ? { ...visit, retries: (visit.retries ?? 0) + 1 }
                : visit,
            )
          : path,
      results,
      status: "running",
      type,
    },
    state: reset,
  });
};

type StepEvent = Exclude<
  FlowEvent,
  FlowCommandEvent | { type: "flow.resumed" }
>;

// A resume of a saved snapshot: a step that was preparing runs its hooks again,
// and a step that waited for the wallet fails, because the request can still
// be open in the wallet.
const onResumed = function (snapshot: FlowSnapshot): FlowSnapshot {
  if (snapshot.status !== "running") {
    return snapshot;
  }
  const { status } = currentVisit(snapshot).state;
  if (status === "preparing") {
    return withState({ snapshot, state: { status: "idle" } });
  }
  if (status !== "signing") {
    return snapshot;
  }
  return pause(
    withState({
      snapshot,
      state: {
        error: new FlowError({
          code: "interrupted",
          message:
            "The page closed while the wallet was open. Check the wallet before you retry.",
        }),
        phase: "sign",
        status: "failed",
      },
    }),
  );
};

type Tools<S extends StepStatus> = {
  definition: AnyDefinition;
  event: StepEvent;
  set: (next: StepState, results?: Record<string, unknown>) => FlowSnapshot;
  settle: (params: {
    next: StepState;
    outcome?: unknown;
    results?: Record<string, unknown>;
  }) => FlowSnapshot;
  snapshot: RunningSnapshot;
  state: Extract<StepState, { status: S }>;
  stepId: string;
  withResult: (value: unknown) => Record<string, unknown>;
};

const onIdle = ({ event, set, snapshot }: Tools<"idle">) =>
  event.type === "step.start" ? set({ status: "preparing" }) : snapshot;

const onPreparing = function ({
  event,
  set,
  settle,
  snapshot,
  withResult,
}: Tools<"preparing">) {
  switch (event.type) {
    case "tx.skipped":
      return settle({
        next: { status: "skipped" },
        outcome: { data: event.data, receipt: undefined },
        results: withResult(event.data),
      });
    case "tx.prepared":
      return set({ status: "signing" }, withResult(event.data));
    case "gate.reached":
      return {
        ...set({ since: event.now, status: "waiting" }, withResult(event.data)),
        status: "waiting",
      } as FlowSnapshot;
    case "tx.failed":
      return event.phase === "prepare"
        ? settle({
            next: { error: event.error, phase: "prepare", status: "failed" },
          })
        : snapshot;
    default:
      return snapshot;
  }
};

const onSigning = function ({
  event,
  set,
  settle,
  snapshot,
  stepId,
}: Tools<"signing">) {
  switch (event.type) {
    case "sign.signed":
      return settle({
        next: { signature: event.signature, status: "signed" },
        outcome: { data: snapshot.results[stepId], signature: event.signature },
      });
    case "tx.failed":
      return event.phase === "sign"
        ? settle({
            next: { error: event.error, phase: "sign", status: "failed" },
          })
        : snapshot;
    case "tx.rejected":
      return settle({ next: { error: event.error, status: "rejected" } });
    case "tx.signed":
      return set({
        hash: event.hash,
        history: [],
        since: event.now,
        status: "pending",
      });
    default:
      return snapshot;
  }
};

const onIncluded = function ({
  event,
  settle,
  snapshot,
  stepId,
}: Tools<"pending"> & { event: Extract<StepEvent, { type: "tx.included" }> }) {
  const { receipt } = event;
  const hash = receipt.transactionHash;
  if (receipt.status === "reverted") {
    return settle({ next: { hash, receipt, status: "reverted" } });
  }
  return settle({
    next: { hash, receipt, status: "succeeded" },
    outcome: { data: snapshot.results[stepId], receipt },
  });
};

const onPending = function (tools: Tools<"pending">) {
  const { event, set, settle, snapshot, state } = tools;
  switch (event.type) {
    case "tx.seen":
      return state.nonce === event.nonce
        ? snapshot
        : set({ ...state, call: event.call ?? state.call, nonce: event.nonce });
    case "tx.repriced":
      return state.hash === event.hash
        ? snapshot
        : set({
            ...state,
            hash: event.hash,
            history: [
              ...state.history,
              { hash: state.hash, replacedAt: event.now },
            ],
          });
    case "tx.included":
      return onIncluded({ ...tools, event });
    case "tx.cancelled":
      return settle({
        next: { hash: state.hash, receipt: event.receipt, status: "cancelled" },
      });
    case "tx.replaced":
      return settle({
        next: {
          hash: state.hash,
          receipt: event.receipt,
          status: "replaced",
          transaction: event.transaction,
        },
      });
    case "tx.lost":
      return settle({
        next: {
          call: state.call,
          error: event.error,
          hash: state.hash,
          nonce: state.nonce,
          status: "lost",
        },
      });
    default:
      return snapshot;
  }
};

export const reduce = function ({
  definition,
  event,
  snapshot,
}: {
  definition: AnyDefinition;
  event: FlowEvent;
  snapshot: FlowSnapshot;
}): FlowSnapshot {
  if (event.type === "flow.resumed") {
    return onResumed(snapshot);
  }
  if (
    event.type === "flow.abandon" ||
    event.type === "flow.continue" ||
    event.type === "flow.retry"
  ) {
    return reduceFlowCommand({ definition, event, snapshot });
  }
  if (snapshot.status !== "running" || snapshot.current !== event.key) {
    return snapshot;
  }
  const { state, stepId } = currentVisit(snapshot);
  const set = (next: StepState, results?: Record<string, unknown>) =>
    withState({ results, snapshot, state: next });
  const tools = {
    definition,
    event,
    set,
    settle({
      next,
      outcome,
      results,
    }: {
      next: StepState;
      outcome?: unknown;
      results?: Record<string, unknown>;
    }) {
      const updated = withState({ results, snapshot, state: next });
      return doneStatuses.includes(next.status)
        ? advance({ definition, outcome, snapshot: updated })
        : pause(updated);
    },
    snapshot,
    stepId,
    withResult: (value: unknown) => ({ ...snapshot.results, [stepId]: value }),
  };
  switch (state.status) {
    case "idle":
      return onIdle({ ...tools, state });
    case "preparing":
      return onPreparing({ ...tools, state });
    case "signing":
      return onSigning({ ...tools, state });
    case "pending":
      return onPending({ ...tools, state });
    default:
      return snapshot;
  }
};
