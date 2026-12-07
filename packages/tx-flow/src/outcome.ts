import {
  FlowAbandonedError,
  FlowDisposedError,
  FlowPausedError,
} from "./errors.ts";
import type { FlowEmitter } from "./events.ts";
import { currentVisit } from "./reducer.ts";
import type { FlowSnapshot, RunningFlow, RunningFlowEvents } from "./types.ts";

const toError = function (snapshot: FlowSnapshot) {
  if (snapshot.status === "paused") {
    const { state, stepId } = currentVisit(snapshot);
    return new FlowPausedError({
      cause: snapshot.error ?? ("error" in state ? state.error : undefined),
      flowId: snapshot.flowId,
      status: state.status,
      stepId,
    });
  }
  return snapshot.status === "abandoned"
    ? new FlowAbandonedError({ flowId: snapshot.flowId })
    : undefined;
};

type OutcomeEvents<Input, Results> = {
  change: RunningFlowEvents<Input, Results>["change"];
  "flow-disposed": [];
  "unexpected-error": [error: Error];
};

export const waitForOutcome = <Input, Results>(
  flow: RunningFlow<Input, Results>,
) =>
  new Promise<
    Extract<
      ReturnType<typeof flow.getSnapshot>,
      { status: "succeeded" | "waiting" }
    >
  >(function (resolve, reject) {
    const events = flow as unknown as FlowEmitter<
      OutcomeEvents<Input, Results>
    >;
    const added: [keyof OutcomeEvents<Input, Results>, never][] = [];
    const stop = () =>
      added.forEach(([event, listener]) => events.off(event, listener));
    const check = function (snapshot: ReturnType<typeof flow.getSnapshot>) {
      if (snapshot.status === "succeeded" || snapshot.status === "waiting") {
        stop();
        resolve(snapshot);
        return true;
      }
      const error = toError(snapshot);
      if (error) {
        stop();
        reject(error);
        return true;
      }
      return false;
    };
    if (check(flow.getSnapshot())) {
      return;
    }
    const listen = function <E extends keyof OutcomeEvents<Input, Results>>(
      event: E,
      listener: (...args: OutcomeEvents<Input, Results>[E]) => void,
    ) {
      events.on(event, listener);
      added.push([event, listener as never]);
    };
    listen("change", function (_snapshot, change) {
      if (change.kind === "flow") {
        check(flow.getSnapshot());
      }
    });
    listen("flow-disposed", function () {
      stop();
      reject(new FlowDisposedError({ flowId: flow.getSnapshot().flowId }));
    });
    listen("unexpected-error", function (error) {
      stop();
      reject(error);
    });
  });
