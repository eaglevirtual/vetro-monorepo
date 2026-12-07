import {
  type Address,
  createPublicClient,
  createWalletClient,
  custom,
} from "viem";
import { foundry, mainnet } from "viem/chains";
import { describe, expect, it, vi } from "vitest";

import { defineFlow } from "../src/defineFlow.ts";
import { engine } from "../src/engine.ts";
import { FlowDisposedError, FlowValidationError } from "../src/errors.ts";
import { waitForOutcome } from "../src/outcome.ts";
import type {
  Change,
  FlowClients,
  FlowSnapshot,
  RunningFlow,
  StepContext,
  StepState,
} from "../src/types.ts";

import { account, createSnapshot, hashA, settledOf } from "./fixtures.ts";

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

type Input = { n: number };
const validate = (input: Input) => (input.n > 0 ? undefined : "No input");

const skippedStep = {
  kind: "tx" as const,
  send: async () => hashA,
  skip: () => true,
};

const start = <Results>(
  definition: Parameters<typeof engine.start<Input, Results>>[0],
) =>
  engine.start(definition, {
    clients: {
      public: { [foundry.id]: publicClient },
      wallet: { [foundry.id]: walletClient },
    },
    flowId: "f",
    input: { n: 1 },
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

const waitForStep = async function (
  flow: RunningFlow,
  status: StepState["status"],
) {
  await vi.waitFor(
    () => expect(flow.getSnapshot().path.at(-1)?.state.status).toBe(status),
    { interval: 5, timeout: 4000 },
  );
};

const describeChange = (snapshot: FlowSnapshot, change: Change) =>
  `${change.kind === "flow" ? `flow:${change.to}` : change.kind === "step" ? `step:${change.to}` : change.reason}(${snapshot.status})`;

describe("engine without a chain", function () {
  it("sends the change of a resume to the listeners that the caller adds", async function () {
    const definition = defineFlow({
      initial: "a",
      steps: { a: { kind: "tx", send: async () => hashA } },
      type: "t",
      validate,
    });
    const saved = createSnapshot({ initial: "a", input: { n: 1 }, type: "t" });
    const flow = engine.resume(definition, {
      clients: {
        public: { [foundry.id]: publicClient },
        wallet: { [foundry.id]: walletClient },
      },
      snapshot: {
        ...saved,
        path: [{ ...saved.path[0]!, kind: "tx", state: { status: "signing" } }],
      },
    });
    const events: string[] = [];
    flow
      .on("user-signing-a-error", (error) =>
        events.push(`error:${(error as { code?: string }).code}`),
      )
      .on("flow-paused", () => events.push("paused"));
    await waitForStatus(flow, ["paused"]);
    expect(events).toEqual(["error:interrupted", "paused"]);
    expect(flow.getSnapshot()).toMatchObject({ retry: "resend" });
  });

  it("rejects waitForOutcome and emits flow-disposed one time when the flow is disposed while it waits for the wallet", async function () {
    const flow = start(
      defineFlow({
        initial: "a",
        steps: {
          a: { kind: "tx", send: () => new Promise<never>(() => undefined) },
        },
        type: "t",
        validate,
      }),
    );
    const outcome = waitForOutcome(flow);
    const disposed = vi.fn();
    flow.on("flow-disposed", disposed);
    await waitForStep(flow, "signing");
    flow.dispose();
    flow.dispose();
    await expect(outcome).rejects.toThrow(FlowDisposedError);
    expect(disposed).toHaveBeenCalledOnce();
  });

  it("rejects a waitForOutcome that starts after the flow is disposed", async function () {
    const flow = start(
      defineFlow({
        initial: "a",
        steps: {
          a: { kind: "tx", send: () => new Promise<never>(() => undefined) },
        },
        type: "t",
        validate,
      }),
    );
    await waitForStep(flow, "signing");
    flow.dispose();
    expect(flow.getSnapshot().status).toBe("running");
    await expect(waitForOutcome(flow)).rejects.toThrow(FlowDisposedError);
  });

  it("does not call a late flow-disposed listener that is removed before the microtask", async function () {
    const flow = start(
      defineFlow({
        initial: "a",
        steps: { a: skippedStep },
        type: "t",
        validate,
      }),
    );
    flow.dispose();
    const late = vi.fn();
    flow.on("flow-disposed", late).off("flow-disposed", late);
    await Promise.resolve();
    expect(late).not.toHaveBeenCalled();
  });

  it.each([
    [
      "send",
      { kind: "tx" as const, send: async () => "" as `0x${string}` },
      "The send function returned no hash",
    ],
    [
      "sign",
      { kind: "sign" as const, sign: async () => "" as `0x${string}` },
      "The sign function returned no signature",
    ],
  ])(
    "pauses when %s returns an empty value",
    async function (_name, step, message) {
      const flow = start(
        defineFlow({ initial: "a", steps: { a: step }, type: "t", validate }),
      );
      await waitForStatus(flow, ["paused"]);
      expect(flow.getSnapshot().path[0]!.state).toMatchObject({
        error: { code: "empty-result", message },
        phase: "sign",
        status: "failed",
      });
      expect(flow.can({ type: "retry" })).toBe(true);
      flow.dispose();
    },
  );

  it("does not open the wallet when the flow is disposed at signing", async function () {
    let sends = 0;
    const flow = start(
      defineFlow({
        initial: "a",
        steps: {
          a: {
            kind: "tx",
            send() {
              sends++;
              return Promise.resolve(hashA);
            },
          },
        },
        type: "t",
        validate,
      }),
    );
    flow.on("change", function (_snapshot, change) {
      if (change.kind === "step" && change.to === "signing") {
        flow.dispose();
      }
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(flow.getSnapshot().path[0]!.state.status).toBe("signing");
    expect(sends).toBe(0);
  });

  it("gives the hooks the number of resend retries of the visit", async function () {
    const seen: string[] = [];
    let sends = 0;
    const flow = start(
      defineFlow({
        initial: "a",
        steps: {
          a: {
            before({ retries }: StepContext<Input>) {
              seen.push(`before:${retries}`);
              return { ready: true };
            },
            kind: "tx",
            send({ retries }) {
              seen.push(`send:${retries}`);
              sends++;
              return Promise.reject(new Error(`sign failed ${sends}`));
            },
          },
        },
        type: "t",
        validate,
      }),
    );
    await waitForStatus(flow, ["paused"]);
    expect(flow.send({ type: "retry" })).toBe(true);
    await vi.waitFor(() => expect(sends).toBe(2), { interval: 5 });
    await waitForStatus(flow, ["paused"]);
    expect(seen).toEqual(["before:0", "send:0", "before:1", "send:1"]);
    expect(flow.getSnapshot().path[0]!.retries).toBe(1);
  });

  it("refuses to resume a snapshot with a step that the definition does not have", function () {
    const definition = defineFlow({
      initial: "permit",
      steps: { permit: skippedStep },
      type: "t",
      validate,
    });
    expect(() =>
      engine.resume(definition, {
        clients: {
          public: { [foundry.id]: publicClient },
          wallet: { [foundry.id]: walletClient },
        },
        snapshot: {
          account,
          chainId: foundry.id,
          current: "approve#0",
          flowId: "f",
          input: { n: 1 },
          path: [
            {
              key: "approve#0",
              kind: "tx",
              state: { status: "idle" },
              stepId: "approve",
            },
          ],
          results: {},
          status: "running",
          type: "t",
        },
      }),
    ).toThrow(
      'The snapshot has the step "approve", which is not a step of flow "t"',
    );
  });

  it("refuses to resume a snapshot whose input is not valid", function () {
    const definition = defineFlow({
      initial: "a",
      steps: { a: skippedStep },
      type: "t",
      validate,
    });
    expect(() =>
      engine.resume(definition, {
        clients: {
          public: { [foundry.id]: publicClient },
          wallet: { [foundry.id]: walletClient },
        },
        snapshot: {
          account,
          chainId: foundry.id,
          current: "a#0",
          flowId: "f",
          input: { n: 0 },
          path: [
            { key: "a#0", kind: "tx", state: { status: "idle" }, stepId: "a" },
          ],
          results: {},
          status: "running",
          type: "t",
        },
      }),
    ).toThrow(new FlowValidationError("No input"));
  });

  it("throws when a public client is on another chain than its key", function () {
    const definition = defineFlow({
      initial: "a",
      steps: { a: skippedStep },
      type: "t",
      validate,
    });
    expect(() =>
      engine.start(definition, {
        clients: {
          public: {
            [foundry.id]: createPublicClient({ chain: mainnet, transport }),
          },
          wallet: { [foundry.id]: walletClient },
        },
        flowId: "f",
        input: { n: 1 },
      }),
    ).toThrow("The public client of chain 31337 is on chain 1");
  });

  it("gives each listener the changes in order with the snapshot of each change, when a listener sends a command", async function () {
    let sends = 0;
    const flow = start(
      defineFlow({
        initial: "a",
        steps: {
          a: {
            kind: "tx",
            send() {
              sends++;
              return Promise.reject(new Error(`sign failed ${sends}`));
            },
          },
        },
        type: "t",
        validate,
      }),
    );
    let retried = false;
    flow.on("change", function (_snapshot, change) {
      if (!retried && change.kind === "step" && change.to === "failed") {
        retried = true;
        flow.send({ type: "retry" });
      }
    });
    const seen: string[] = [];
    flow.on("change", function (snapshot, change) {
      seen.push(describeChange(snapshot, change));
    });
    await vi.waitFor(() => expect(sends).toBe(2), { interval: 5 });
    await waitForStatus(flow, ["paused"]);
    expect(seen).toEqual([
      "step:preparing(running)",
      "step:signing(running)",
      "step:failed(paused)",
      "flow:paused(paused)",
      "step:idle(running)",
      "flow:running(running)",
      "step:preparing(running)",
      "step:signing(running)",
      "step:failed(paused)",
      "flow:paused(paused)",
    ]);
  });

  it("settles waitForOutcome on the retry, when a step error listener sends the retry and then waits", async function () {
    let sends = 0;
    const flow = start(
      defineFlow({
        initial: "a",
        steps: {
          a: {
            kind: "tx",
            send() {
              sends++;
              return Promise.reject(new Error(`sign failed ${sends}`));
            },
          },
        },
        type: "t",
        validate,
      }),
    );
    const outcome = new Promise<unknown>(function (resolve) {
      flow.on("user-signing-a-error", function () {
        if (sends === 1) {
          flow.send({ type: "retry" });
          resolve(waitForOutcome(flow).catch((error: unknown) => error));
        }
      });
    });
    expect(await outcome).toMatchObject({
      cause: { message: "sign failed 2" },
      name: "FlowPausedError",
    });
  });

  it("keeps the flow running when a listener throws, and calls the other listeners", async function () {
    const errors: unknown[] = [];
    const realQueueMicrotask = globalThis.queueMicrotask;
    const queueMicrotask = vi
      .spyOn(globalThis, "queueMicrotask")
      .mockImplementation(function (callback) {
        realQueueMicrotask(function () {
          try {
            callback();
          } catch (error) {
            errors.push(error);
          }
        });
      });
    const flow = start(
      defineFlow({
        initial: "a",
        steps: { a: skippedStep },
        type: "t",
        validate,
      }),
    );
    flow.on("change", function () {
      throw new Error("listener bug");
    });
    let calls = 0;
    flow.on("change", function () {
      calls++;
    });
    const final = await settledOf(flow);
    await new Promise((resolve) => setTimeout(resolve, 0));
    queueMicrotask.mockRestore();
    expect(final.status).toBe("succeeded");
    expect(calls).toBe(3);
    expect(errors).toEqual([
      new Error("listener bug"),
      new Error("listener bug"),
      new Error("listener bug"),
    ]);
  });

  it("ignores the result of before when the flow was abandoned during preparing", async function () {
    let resolveBefore: (value: { ready: boolean }) => void = () => undefined;
    const before = () =>
      new Promise<{ ready: boolean }>(function (resolve) {
        resolveBefore = resolve;
      });
    let sends = 0;
    const flow = start(
      defineFlow({
        initial: "a",
        steps: {
          a: {
            before,
            kind: "tx",
            send() {
              sends++;
              return Promise.resolve(hashA);
            },
          },
        },
        type: "t",
        validate,
      }),
    );
    await vi.waitFor(
      () => expect(flow.getSnapshot().path[0]!.state.status).toBe("preparing"),
      { interval: 5 },
    );
    expect(flow.send({ type: "abandon" })).toBe(true);
    resolveBefore({ ready: true });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(flow.getSnapshot()).toMatchObject({
      results: {},
      status: "abandoned",
    });
    expect(flow.getSnapshot().path[0]!.state).toEqual({ status: "preparing" });
    expect(sends).toBe(0);
  });

  it("pauses with no retry when a function next throws, and keeps the step done", async function () {
    const flow = start(
      defineFlow({
        initial: "a",
        steps: {
          a: {
            ...skippedStep,
            next() {
              throw new Error("next bug");
            },
          },
        },
        type: "t",
        validate,
      }),
    );
    await expect(waitForOutcome(flow)).rejects.toMatchObject({
      cause: { code: "definition-failed" },
    });
    expect(flow.getSnapshot()).toMatchObject({
      error: { message: 'The next step of "a" failed: next bug' },
      path: [{ key: "a#0", state: { status: "skipped" } }],
      retry: "none",
      status: "paused",
    });
    expect(flow.can({ type: "retry" })).toBe(false);
    expect(flow.send({ type: "abandon" })).toBe(true);
    await expect(settledOf(flow)).resolves.toMatchObject({
      status: "abandoned",
    });
  });

  it("refuses every command after dispose, as send does", async function () {
    const flow = start(
      defineFlow({
        initial: "a",
        steps: {
          a: {
            kind: "tx",
            send: () => Promise.reject(new Error("no")),
          },
        },
        type: "t",
        validate,
      }),
    );
    await waitForStatus(flow, ["paused"]);
    expect(flow.can({ type: "retry" })).toBe(true);
    flow.dispose();
    expect(flow.can({ type: "retry" })).toBe(false);
    expect(flow.can({ type: "abandon" })).toBe(false);
    expect(flow.send({ type: "retry" })).toBe(false);
  });
});

describe("client checks", function () {
  const otherAccount = "0x0000000000000000000000000000000000000002";
  const definition = defineFlow({
    initial: "a",
    steps: { a: skippedStep },
    type: "t",
    validate,
  });
  const startWith = (clients: unknown, chainId?: number) =>
    engine.start(definition, {
      chainId,
      clients: clients as FlowClients,
      flowId: "f",
      input: { n: 1 },
    });
  const walletOn = (
    chain: typeof foundry | typeof mainnet,
    address: Address = account,
  ) => createWalletClient({ account: address, chain, transport });

  it.each([undefined, { public: { [foundry.id]: publicClient } }])(
    "throws at start and restore when clients has no public or wallet object (%o)",
    function (clients) {
      const message = "clients needs a public and a wallet object, by chain id";
      expect(() => startWith(clients)).toThrow(message);
      expect(() =>
        engine.resume(definition, {
          clients: clients as unknown as FlowClients,
          snapshot: createSnapshot({
            initial: "a",
            input: { n: 1 },
            type: "t",
          }),
        }),
      ).toThrow(message);
    },
  );

  it.each([
    ["undefined", undefined],
    ["with no account", createWalletClient({ chain: foundry, transport })],
  ])("throws when a wallet client is %s", function (_name, client) {
    expect(() =>
      startWith({
        public: { [foundry.id]: publicClient },
        wallet: { [foundry.id]: client },
      }),
    ).toThrow("The wallet client of chain 31337 has no account");
  });

  it("throws when a wallet client is on another chain than its key", function () {
    expect(() =>
      startWith(
        {
          public: { [foundry.id]: publicClient },
          wallet: { [foundry.id]: walletClient, [mainnet.id]: walletClient },
        },
        foundry.id,
      ),
    ).toThrow("The wallet client of chain 1 is on chain 31337");
  });

  it("throws when the wallet clients have different accounts", function () {
    expect(() =>
      startWith(
        {
          public: { [foundry.id]: publicClient },
          wallet: {
            [foundry.id]: walletClient,
            [mainnet.id]: walletOn(mainnet, otherAccount),
          },
        },
        foundry.id,
      ),
    ).toThrow("The wallet clients have different accounts");
  });

  it("throws when the chain of the flow has no wallet client", function () {
    expect(() =>
      startWith(
        {
          public: {
            [foundry.id]: publicClient,
            [mainnet.id]: createPublicClient({ chain: mainnet, transport }),
          },
          wallet: { [foundry.id]: walletClient },
        },
        mainnet.id,
      ),
    ).toThrow(
      "The flow is on chain 1, but clients.wallet has no client for it",
    );
  });

  it("throws when a public client of a chain of the flow is undefined", function () {
    expect(() =>
      startWith({
        public: { [foundry.id]: undefined },
        wallet: { [foundry.id]: walletClient },
      }),
    ).toThrow(
      "The flow uses chain 31337, but clients.public has no client for it",
    );
  });

  it("refuses to resume with a wallet account that is not the account of the snapshot", function () {
    expect(() =>
      engine.resume(definition, {
        clients: {
          public: { [foundry.id]: publicClient },
          wallet: { [foundry.id]: walletOn(foundry, otherAccount) },
        },
        snapshot: createSnapshot({ initial: "a", input: { n: 1 }, type: "t" }),
      }),
    ).toThrow(
      `The wallet client account is not ${account}, the account of the snapshot`,
    );
  });
});
