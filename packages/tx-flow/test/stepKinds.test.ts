import {
  createPublicClient,
  createWalletClient,
  custom,
  type Hex,
  UserRejectedRequestError,
} from "viem";
import { foundry } from "viem/chains";
import { describe, expect, it, vi } from "vitest";

import { defineFlow } from "../src/defineFlow.ts";
import { engine } from "../src/engine.ts";
import { waitForOutcome } from "../src/outcome.ts";
import type { FlowSnapshot, RunningFlow, StepContext } from "../src/types.ts";

import { account, createSnapshot, hashA } from "./fixtures.ts";

const transport = custom(
  {
    async request({ method }: { method: string }) {
      if (method === "eth_chainId") {
        return "0x7a69";
      }
      if (method === "eth_accounts") {
        return [account];
      }
      throw new Error(`No ${method}`);
    },
  },
  { retryCount: 0 },
);
const walletClient = createWalletClient({ account, chain: foundry, transport });
const publicClient = createPublicClient({ chain: foundry, transport });

const signatureA: Hex = `0x${"1".repeat(130)}`;
const signatureB: Hex = `0x${"2".repeat(130)}`;

type Input = { n: number };
const validate = (input: Input) => (input.n > 0 ? undefined : "No input");

const start = <Results>(
  definition: Parameters<typeof engine.start<Input, Results>>[0],
) =>
  engine.start(definition, {
    clients: {
      public: { [foundry.id]: publicClient },
      wallet: { [foundry.id]: walletClient },
    },
    flowId: "f",
    input: { n: 7 },
  });

const waitForStatus = async function (
  flow: RunningFlow,
  statuses: FlowSnapshot["status"][],
) {
  await vi.waitFor(
    () => expect(statuses).toContain(flow.getSnapshot().status),
    { interval: 5, timeout: 4000 },
  );
};

const rejection = () =>
  new UserRejectedRequestError(new Error("User rejected the request"));

describe("sign steps", function () {
  it("saves the signature and gives it to the next steps", async function () {
    const seen: (Hex | undefined)[] = [];
    const flow = start(
      defineFlow({
        initial: "terms",
        steps: {
          claim: {
            kind: "tx",
            send: async () => hashA,
            skip({ signatures }) {
              seen.push(signatures.terms);
              return true;
            },
          },
          terms: {
            before: ({ input }: StepContext<Input>) => ({ amount: input.n }),
            kind: "sign",
            next: "claim",
            sign: async (_ctx, { amount }) =>
              amount === 7 ? signatureA : signatureB,
          },
        },
        type: "t",
        validate,
      }),
    );
    await waitForStatus(flow, ["succeeded"]);
    expect(seen).toEqual([signatureA]);
    expect(flow.getSnapshot().path.map((visit) => visit.state)).toEqual([
      { signature: signatureA, status: "signed" },
      { status: "skipped" },
    ]);
    expect(flow.getSnapshot().results.terms).toEqual({ amount: 7 });
  });

  it("pauses when the user rejects the signature, and signs again on retry", async function () {
    let calls = 0;
    const flow = start(
      defineFlow({
        initial: "terms",
        steps: {
          terms: {
            kind: "sign",
            async sign() {
              calls++;
              if (calls === 1) {
                throw rejection();
              }
              return signatureB;
            },
          },
        },
        type: "t",
        validate,
      }),
    );
    await waitForStatus(flow, ["paused"]);
    expect(flow.getSnapshot().path[0]!.state.status).toBe("rejected");
    expect(flow.send({ type: "retry" })).toBe(true);
    await waitForStatus(flow, ["succeeded"]);
    expect(calls).toBe(2);
    expect(flow.getSnapshot().path[0]!.state).toEqual({
      signature: signatureB,
      status: "signed",
    });
  });

  it("emits the signature to the listeners", async function () {
    const flow = start(
      defineFlow({
        initial: "terms",
        steps: { terms: { kind: "sign", sign: async () => signatureA } },
        type: "t",
        validate,
      }),
    );
    const events: string[] = [];
    const emitter = flow;
    emitter.on("pre-terms", () => events.push("pre"));
    emitter.on("terms-signed", (signature) => events.push(signature));
    emitter.on("terms-settled", () => events.push("settled"));
    await waitForStatus(flow, ["succeeded"]);
    expect(events).toEqual(["pre", signatureA, "settled"]);
  });
});

describe("gate steps", function () {
  const gateFlow = (skip = false) =>
    defineFlow({
      initial: "deliver",
      steps: {
        claim: {
          kind: "tx",
          send: async () => hashA,
          skip: () => true,
        },
        deliver: {
          before: ({ input }: StepContext<Input>) => ({ id: input.n }),
          kind: "gate",
          next: (_ctx, { data }) => (data.id === 7 ? "claim" : "done"),
          skip: () => skip,
        },
      },
      type: "t",
      validate,
    });

  it("ends the attempt at a gate, and runs the next steps on continue", async function () {
    const flow = start(gateFlow());
    const events: string[] = [];
    const emitter = flow;
    emitter.on("deliver-waiting", () => events.push("waiting"));
    emitter.on("flow-waiting", () => events.push("flow-waiting"));
    emitter.on("deliver-completed", () => events.push("completed"));
    const outcome = await waitForOutcome(flow);
    expect(outcome.status).toBe("waiting");
    expect(flow.getSnapshot().results.deliver).toEqual({ id: 7 });
    expect(flow.can({ type: "continue" })).toBe(true);
    expect(flow.send({ type: "continue" })).toBe(true);
    await waitForStatus(flow, ["succeeded"]);
    expect(flow.getSnapshot().path.map((visit) => visit.state.status)).toEqual([
      "completed",
      "skipped",
    ]);
    expect(events).toEqual(["waiting", "flow-waiting", "completed"]);
  });

  it("pauses with no wallet request when the step after a gate is not ready, and runs it on retry", async function () {
    let ready = false;
    const sign = vi.fn(async () => signatureA);
    const flow = start(
      defineFlow({
        initial: "provable",
        steps: {
          provable: { kind: "gate", next: "prove" },
          prove: {
            before() {
              if (!ready) {
                throw new Error("The withdrawal is not provable");
              }
            },
            kind: "sign",
            sign,
          },
        },
        type: "t",
        validate,
      }),
    );
    await waitForOutcome(flow);
    flow.send({ type: "continue" });
    await expect(waitForOutcome(flow)).rejects.toMatchObject({
      cause: { message: "The withdrawal is not provable" },
      name: "FlowPausedError",
      status: "failed",
      stepId: "prove",
    });
    expect(flow.getSnapshot()).toMatchObject({
      retry: "resend",
      status: "paused",
    });
    expect(flow.getSnapshot().path[1]!.state).toMatchObject({
      phase: "prepare",
      status: "failed",
    });
    expect(sign).not.toHaveBeenCalled();
    ready = true;
    flow.send({ type: "retry" });
    await expect(waitForOutcome(flow)).resolves.toMatchObject({
      status: "succeeded",
    });
    expect(sign).toHaveBeenCalledOnce();
  });

  it("refuses continue when the flow does not wait", async function () {
    const flow = start(gateFlow());
    expect(flow.send({ type: "continue" })).toBe(false);
    await waitForStatus(flow, ["waiting"]);
    flow.send({ type: "continue" });
    await waitForStatus(flow, ["succeeded"]);
    expect(flow.send({ type: "continue" })).toBe(false);
  });

  it("passes a gate that skip skips, with no wait", async function () {
    const flow = start(gateFlow(true));
    await waitForStatus(flow, ["succeeded"]);
    expect(flow.getSnapshot().path[0]!.state).toEqual({ status: "skipped" });
  });

  it("does not use the wallet", async function () {
    const request = vi.fn(async function () {
      throw new Error("The wallet is not available");
    });
    const flow = engine.start(gateFlow(), {
      clients: {
        public: { [foundry.id]: publicClient },
        wallet: {
          [foundry.id]: createWalletClient({
            account,
            chain: foundry,
            transport: custom({ request }),
          }),
        },
      },
      flowId: "f",
      input: { n: 1 },
    });
    await waitForStatus(flow, ["waiting"]);
    expect(request).not.toHaveBeenCalled();
  });

  it("abandons a waiting flow", async function () {
    const flow = start(gateFlow());
    await waitForStatus(flow, ["waiting"]);
    expect(flow.send({ type: "abandon" })).toBe(true);
    expect(flow.getSnapshot().status).toBe("abandoned");
  });

  it("continues a waiting flow after a resume", async function () {
    const saved = createSnapshot({
      initial: "deliver",
      input: { n: 7 },
      type: "t",
    });
    const flow = engine.resume(gateFlow(), {
      clients: {
        public: { [foundry.id]: publicClient },
        wallet: { [foundry.id]: walletClient },
      },
      snapshot: {
        ...saved,
        current: "deliver#0",
        path: [
          {
            key: "deliver#0",
            kind: "gate",
            state: { since: 0, status: "waiting" },
            stepId: "deliver",
          },
        ],
        results: { deliver: { id: 7 } },
        status: "waiting",
      },
    });
    expect(flow.getSnapshot().status).toBe("waiting");
    expect(flow.send({ type: "continue" })).toBe(true);
    await waitForStatus(flow, ["succeeded"]);
  });
});
