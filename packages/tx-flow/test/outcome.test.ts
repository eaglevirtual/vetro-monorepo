import { EventEmitter } from "events";
import { describe, expect, it } from "vitest";

import { waitForOutcome } from "../src/outcome.ts";
import type { RunningFlow } from "../src/types.ts";

import { createSnapshot } from "./fixtures.ts";

const createFakeFlow = function () {
  const emitter = new EventEmitter();
  const snapshot = createSnapshot({ initial: "a", input: {} });
  const flow = {
    emitter,
    getSnapshot: () => snapshot,
    off(event: string, listener: (...args: unknown[]) => void) {
      emitter.off(event, listener);
      return flow;
    },
    on(event: string, listener: (...args: unknown[]) => void) {
      emitter.on(event, listener);
      return flow;
    },
  };
  return flow;
};

describe("waitForOutcome", function () {
  it("rejects with the error of unexpected-error and removes its listeners", async function () {
    const flow = createFakeFlow();
    const outcome = waitForOutcome(flow as unknown as RunningFlow);
    const error = new Error("engine bug");
    flow.emitter.emit("unexpected-error", error);
    await expect(outcome).rejects.toBe(error);
    expect(flow.emitter.eventNames()).toEqual([]);
  });
});
