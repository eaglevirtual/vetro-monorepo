import {
  createWalletClient,
  custom,
  type Hash,
  http,
  parseGwei,
  UserRejectedRequestError,
} from "viem";
import {
  dropTransaction,
  getTransactionReceipt,
  sendTransaction,
} from "viem/actions";
import { foundry } from "viem/chains";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { deserialize, serialize } from "../../src/codec.ts";
import { defineFlow } from "../../src/defineFlow.ts";
import { engine } from "../../src/engine.ts";
import { FlowValidationError, MaxVisitsError } from "../../src/errors.ts";
import type {
  Change,
  FlowSnapshot,
  RunningFlow,
  StepContext,
} from "../../src/types.ts";
import { settledOf } from "../fixtures.ts";

import {
  account,
  createAnvilPublicClient,
  currentState,
  mineBlock,
  other,
  pendingHash,
  pendingNonce,
  publicClient,
  record,
  rpcUrl,
  sendTo,
  setReverts,
  startAnvil,
  stateOf,
  target,
  testClient,
  waitFor,
  walletClient,
} from "./helpers.ts";

type Input = { amount: bigint };
type Ctx = StepContext<Input>;
type RouteInput = { route: "a" | "b" };

const validate = (input: Input) =>
  input.amount > 0n ? undefined : "Amount must be greater than 0";

const demoFlow = ({ allowance = 10n }: { allowance?: bigint } = {}) =>
  defineFlow({
    initial: "approve",
    steps: {
      approve: {
        before: async () => ({ allowance }),
        kind: "tx",
        next: "deposit",
        send: ({ walletClient: client }) => sendTo({ client, to: other }),
        skip: ({ input }, data) => data.allowance >= input.amount,
      },
      deposit: {
        kind: "tx",
        send: ({ walletClient: client }) =>
          sendTo({ client, gas: 50_000n, to: target }),
      },
    },
    type: "demo",
    validate,
  });

const start = <Results>(
  definition: Parameters<typeof engine.start<Input, Results>>[0],
  input: Input = { amount: 5n },
) =>
  engine.start(definition, {
    clients: {
      public: { [foundry.id]: publicClient },
      wallet: { [foundry.id]: walletClient },
    },
    flowId: "f",
    input,
  });

const minePending = async function (flow: RunningFlow, key: string) {
  await waitFor(() => pendingHash(flow, key) !== undefined);
  await mineBlock();
};

const settledOrPaused = (flow: RunningFlow) =>
  waitFor(() => flow.getSnapshot().status !== "running");

let stopAnvil: () => void;

beforeAll(async function () {
  stopAnvil = await startAnvil();
});

afterAll(() => stopAnvil());

beforeEach(async function () {
  await setReverts(false);
  await mineBlock();
});

describe("engine scenarios", function () {
  it("skips the approve when the allowance is enough, in the exact change order", async function () {
    const flow = start(demoFlow());
    const log = record(flow);
    await minePending(flow, "deposit#0");
    const final = await settledOf(flow);
    expect(final.status).toBe("succeeded");
    expect(log).toEqual([
      "approve#0:preparing",
      "approve#0:skipped",
      "deposit#0:preparing",
      "deposit#0:signing",
      "deposit#0:pending",
      "deposit#0:succeeded",
      "flow:succeeded",
    ]);
  });

  it("sends the approve, then the deposit, when the allowance is low", async function () {
    const flow = start(demoFlow({ allowance: 0n }));
    await minePending(flow, "approve#0");
    await minePending(flow, "deposit#0");
    const final = await settledOf(flow);
    expect(final.path.map((visit) => [visit.key, visit.state.status])).toEqual([
      ["approve#0", "succeeded"],
      ["deposit#0", "succeeded"],
    ]);
  });

  it("pauses on a revert, and a retry succeeds while the approve stays skipped", async function () {
    await setReverts(true);
    const flow = start(demoFlow());
    await minePending(flow, "deposit#0");
    await settledOrPaused(flow);
    expect(stateOf(flow, "deposit#0")?.status).toBe("reverted");
    expect(flow.getSnapshot()).toMatchObject({
      retry: "resend",
      status: "paused",
    });
    await setReverts(false);
    expect(flow.send({ type: "retry" })).toBe(true);
    await minePending(flow, "deposit#0");
    const final = await settledOf(flow);
    expect(final.status).toBe("succeeded");
    expect(final.path.map((visit) => [visit.key, visit.state.status])).toEqual([
      ["approve#0", "skipped"],
      ["deposit#0", "succeeded"],
    ]);
  });

  it("marks a user rejection as rejected, and abandon gives abandoned", async function () {
    const definition = defineFlow({
      initial: "deposit",
      steps: {
        deposit: {
          kind: "tx",
          send: () =>
            Promise.reject(new UserRejectedRequestError(new Error("no"))),
        },
      },
      type: "reject",
      validate,
    });
    const flow = start(definition);
    await settledOrPaused(flow);
    expect(stateOf(flow, "deposit#0")?.status).toBe("rejected");
    expect(flow.send({ type: "abandon" })).toBe(true);
    expect((await settledOf(flow)).status).toBe("abandoned");
  });

  it("refuses abandon and retry while a transaction is pending", async function () {
    const flow = start(demoFlow());
    await waitFor(() => pendingHash(flow, "deposit#0") !== undefined);
    expect(flow.can({ type: "abandon" })).toBe(false);
    expect(flow.can({ type: "retry" })).toBe(false);
    expect(flow.send({ type: "abandon" })).toBe(false);
    expect(flow.send({ type: "retry" })).toBe(false);
    await mineBlock();
    expect((await settledOf(flow)).status).toBe("succeeded");
  });

  it("follows a speed up to the new hash", async function () {
    const flow = start(demoFlow());
    const updates: { change: Change; snapshot: FlowSnapshot }[] = [];
    flow.on("change", function (snapshot, change) {
      updates.push({ change, snapshot });
    });
    await waitFor(() => pendingNonce(flow, "deposit#0") !== undefined);
    const original = pendingHash(flow, "deposit#0")!;
    const faster = await sendTransaction(walletClient, {
      gas: 50_000n,
      maxFeePerGas: parseGwei("20"),
      maxPriorityFeePerGas: parseGwei("10"),
      nonce: pendingNonce(flow, "deposit#0"),
      to: target,
    });
    await mineBlock();
    const final = await settledOf(flow);
    expect(final.path[1]!.state).toMatchObject({
      hash: faster,
      status: "succeeded",
    });
    const repriced = updates.findIndex(
      ({ change }) => change.kind === "update" && change.reason === "repriced",
    );
    const succeeded = updates.findIndex(
      ({ change }) => change.kind === "step" && change.to === "succeeded",
    );
    expect(repriced).toBeGreaterThan(-1);
    expect(repriced).toBeLessThan(succeeded);
    expect(updates[repriced]!.snapshot.path[1]!.state).toMatchObject({
      hash: faster,
      history: [{ hash: original }],
      status: "pending",
    });
  });

  it("reports a wallet cancel as cancelled", async function () {
    const flow = start(demoFlow());
    await waitFor(() => pendingNonce(flow, "deposit#0") !== undefined);
    await sendTransaction(walletClient, {
      maxFeePerGas: parseGwei("20"),
      maxPriorityFeePerGas: parseGwei("10"),
      nonce: pendingNonce(flow, "deposit#0"),
      to: account.address,
      value: 0n,
    });
    await mineBlock();
    await settledOrPaused(flow);
    expect(stateOf(flow, "deposit#0")?.status).toBe("cancelled");
    expect(flow.getSnapshot()).toMatchObject({
      retry: "resend",
      status: "paused",
    });
  });

  it("resumes a pending transaction from a JSON snapshot", async function () {
    const flow = start(demoFlow());
    await waitFor(() => pendingHash(flow, "deposit#0") !== undefined);
    const saved = serialize(flow.getSnapshot());
    flow.dispose();
    const resumed = engine.resume(demoFlow(), {
      clients: {
        public: { [foundry.id]: publicClient },
        wallet: { [foundry.id]: walletClient },
      },
      snapshot: deserialize(saved),
    });
    await mineBlock();
    const final = await settledOf(resumed);
    expect(final.status).toBe("succeeded");
    expect(final.results.approve).toEqual({ allowance: 10n });
  });

  it("finds after a resume that another transaction replaced the pending one", async function () {
    const flow = start(demoFlow());
    await waitFor(() => pendingNonce(flow, "deposit#0") !== undefined);
    const snapshot = flow.getSnapshot();
    flow.dispose();
    const hash = pendingHash(flow, "deposit#0")!;
    await dropTransaction(testClient, { hash });
    await sendTransaction(walletClient, {
      nonce: pendingNonce(flow, "deposit#0"),
      to: other,
    });
    await mineBlock();
    const resumed = engine.resume(demoFlow(), {
      clients: {
        public: { [foundry.id]: createAnvilPublicClient() },
        wallet: { [foundry.id]: walletClient },
      },
      snapshot,
    });
    await settledOrPaused(resumed);
    expect(stateOf(resumed, "deposit#0")).toMatchObject({
      hash,
      status: "replaced",
      transaction: { to: other },
    });
    expect(resumed.getSnapshot()).toMatchObject({
      retry: "resend",
      status: "paused",
    });
  });

  it("turns a resumed signing state into a failed step without a new send", async function () {
    let sends = 0;
    const definition = defineFlow({
      initial: "deposit",
      steps: {
        deposit: {
          kind: "tx",
          send({ walletClient: client }) {
            sends++;
            return sendTo({ client, gas: 50_000n, to: target });
          },
        },
      },
      type: "signing",
      validate,
    });
    const flow = start(definition);
    await waitFor(() => pendingHash(flow, "deposit#0") !== undefined);
    const snapshot = flow.getSnapshot();
    flow.dispose();
    await mineBlock();
    const signing: FlowSnapshot = {
      ...snapshot,
      path: [
        {
          key: "deposit#0",
          kind: "tx",
          state: { status: "signing" },
          stepId: "deposit",
        },
      ],
    };
    sends = 0;
    const resumed = engine.resume(definition, {
      clients: {
        public: { [foundry.id]: publicClient },
        wallet: { [foundry.id]: walletClient },
      },
      snapshot: signing,
    });
    await settledOrPaused(resumed);
    expect(currentState(resumed)).toMatchObject({
      error: {
        message:
          "The page closed while the wallet was open. Check the wallet before you retry.",
      },
      phase: "sign",
      status: "failed",
    });
    expect(resumed.getSnapshot()).toMatchObject({
      retry: "resend",
      status: "paused",
    });
    expect(sends).toBe(0);
  });

  it("fails in the sign phase when the gas estimate reverts", async function () {
    await setReverts(true);
    const definition = defineFlow({
      initial: "deposit",
      steps: {
        deposit: {
          kind: "tx",
          send: ({ walletClient: client }) => sendTo({ client, to: target }),
        },
      },
      type: "estimate",
      validate,
    });
    const flow = start(definition);
    await settledOrPaused(flow);
    expect(currentState(flow)).toMatchObject({
      phase: "sign",
      status: "failed",
    });
  });
});

describe("branches and loops", function () {
  const createRouteFlow = (onRun: () => void) =>
    defineFlow({
      initial: "route",
      steps: {
        a: {
          kind: "tx",
          send: ({ walletClient: client }) =>
            sendTo({ client, gas: 50_000n, to: target }),
        },
        b1: {
          kind: "tx",
          next: "b2",
          send: ({ walletClient: client }) =>
            sendTo({ client, gas: 50_000n, to: target }),
        },
        b2: {
          kind: "tx",
          send: ({ walletClient: client }) => sendTo({ client, to: other }),
        },
        route: {
          async before({ input }: StepContext<RouteInput>) {
            onRun();
            return input.route;
          },
          kind: "tx",
          next: (_ctx, { data }) => (data === "a" ? "a" : "b1"),
          send: ({ walletClient: client }) => sendTo({ client, to: other }),
          skip: () => true,
        },
      },
      type: "route",
      validate: (input: RouteInput) => (input.route ? undefined : "No route"),
    });

  const startRoute = (
    definition: ReturnType<typeof createRouteFlow>,
    route: RouteInput["route"],
  ) =>
    engine.start(definition, {
      clients: {
        public: { [foundry.id]: publicClient },
        wallet: { [foundry.id]: walletClient },
      },
      flowId: "r",
      input: { route },
    });

  it("visits only the steps of branch a", async function () {
    const flow = startRoute(
      createRouteFlow(() => undefined),
      "a",
    );
    await minePending(flow, "a#0");
    const final = await settledOf(flow);
    expect(final.path.map((visit) => visit.key)).toEqual(["route#0", "a#0"]);
  });

  it("visits only the steps of branch b", async function () {
    const flow = startRoute(
      createRouteFlow(() => undefined),
      "b",
    );
    await minePending(flow, "b1#0");
    await minePending(flow, "b2#0");
    const final = await settledOf(flow);
    expect(final.path.map((visit) => visit.key)).toEqual([
      "route#0",
      "b1#0",
      "b2#0",
    ]);
  });

  it("resumes in the middle of a branch without running the step that branched again", async function () {
    let runs = 0;
    const definition = createRouteFlow(() => runs++);
    const flow = startRoute(definition, "b");
    await waitFor(() => pendingHash(flow, "b1#0") !== undefined);
    const saved = serialize(flow.getSnapshot());
    flow.dispose();
    const resumed = engine.resume(definition, {
      clients: {
        public: { [foundry.id]: publicClient },
        wallet: { [foundry.id]: walletClient },
      },
      snapshot: deserialize(saved),
    });
    await mineBlock();
    await minePending(resumed, "b2#0");
    const final = await settledOf(resumed);
    expect(final.path.map((visit) => [visit.key, visit.state.status])).toEqual([
      ["route#0", "skipped"],
      ["b1#0", "succeeded"],
      ["b2#0", "succeeded"],
    ]);
    expect(runs).toBe(1);
  });

  const createLoopFlow = ({
    maxVisits,
    onSend = () => undefined,
  }: {
    maxVisits?: number;
    onSend?: () => void;
  }) =>
    defineFlow({
      initial: "claim",
      maxVisits,
      steps: {
        claim: {
          kind: "tx",
          next: ({ visit }) => (visit < 2 ? "claim" : "done"),
          send({ walletClient: client }) {
            onSend();
            return sendTo({ client, gas: 50_000n, to: target });
          },
        },
      },
      type: "loop",
      validate,
    });

  it("loops three times with three hashes", async function () {
    const flow = start(createLoopFlow({}));
    await minePending(flow, "claim#0");
    await minePending(flow, "claim#1");
    await minePending(flow, "claim#2");
    const final = await settledOf(flow);
    expect(final.path.map((visit) => [visit.key, visit.state.status])).toEqual([
      ["claim#0", "succeeded"],
      ["claim#1", "succeeded"],
      ["claim#2", "succeeded"],
    ]);
    const hashes = final.path.map((visit) =>
      visit.state.status === "succeeded" ? visit.state.hash : undefined,
    );
    expect(new Set(hashes).size).toBe(3);
    expect(hashes).not.toContain(undefined);
  });

  it("pauses a loop at maxVisits with MaxVisitsError", async function () {
    let sends = 0;
    const flow = start(createLoopFlow({ maxVisits: 2, onSend: () => sends++ }));
    await minePending(flow, "claim#0");
    await minePending(flow, "claim#1");
    await settledOrPaused(flow);
    const state = currentState(flow);
    expect(flow.getSnapshot()).toMatchObject({
      current: "claim#2",
      status: "paused",
    });
    expect(state?.status === "failed" && state.error).toBeInstanceOf(
      MaxVisitsError,
    );
    expect(sends).toBe(2);
    expect(flow.can({ type: "retry" })).toBe(false);
    expect(flow.send({ type: "retry" })).toBe(false);
    expect(flow.send({ type: "abandon" })).toBe(true);
    expect((await settledOf(flow)).status).toBe("abandoned");
    expect(sends).toBe(2);
  });

  it("resumes in the middle of a loop and continues with the next visit", async function () {
    const definition = createLoopFlow({});
    const flow = start(definition);
    await minePending(flow, "claim#0");
    await waitFor(() => pendingHash(flow, "claim#1") !== undefined);
    const saved = serialize(flow.getSnapshot());
    flow.dispose();
    const resumed = engine.resume(definition, {
      clients: {
        public: { [foundry.id]: publicClient },
        wallet: { [foundry.id]: walletClient },
      },
      snapshot: deserialize(saved),
    });
    await mineBlock();
    await minePending(resumed, "claim#2");
    const final = await settledOf(resumed);
    expect(final.path.map((visit) => [visit.key, visit.state.status])).toEqual([
      ["claim#0", "succeeded"],
      ["claim#1", "succeeded"],
      ["claim#2", "succeeded"],
    ]);
  });
});

describe("start checks", function () {
  it("throws FlowValidationError for an invalid input and does not send", function () {
    let sends = 0;
    const definition = defineFlow({
      initial: "deposit",
      steps: {
        deposit: {
          kind: "tx",
          send({ walletClient: client }) {
            sends++;
            return sendTo({ client, to: target });
          },
        },
      },
      type: "validate",
      validate,
    });
    expect(() => start(definition, { amount: 0n })).toThrow(
      new FlowValidationError("Amount must be greater than 0"),
    );
    expect(() => start(definition, { amount: 0n })).toThrow(
      FlowValidationError,
    );
    expect(sends).toBe(0);
  });

  it("fails in the prepare phase when the wallet is on a different chain", async function () {
    const base = http(rpcUrl)({ chain: foundry });
    const wrongChainWallet = createWalletClient({
      account,
      chain: foundry,
      transport: custom({
        request: (args: { method: string; params?: unknown }) =>
          args.method === "eth_chainId"
            ? Promise.resolve("0x1")
            : base.request(args),
      }),
    });
    let sends = 0;
    const definition = defineFlow({
      initial: "deposit",
      steps: {
        deposit: {
          kind: "tx",
          send({ walletClient: client }) {
            sends++;
            return sendTo({ client, to: target });
          },
        },
      },
      type: "chain",
      validate,
    });
    const flow = engine.start(definition, {
      clients: {
        public: { [foundry.id]: publicClient },
        wallet: { [foundry.id]: wrongChainWallet },
      },
      flowId: "c",
      input: { amount: 1n },
    });
    await settledOrPaused(flow);
    expect(currentState(flow)).toMatchObject({
      error: {
        message: "The wallet is on chain 1, but the step needs chain 31337",
      },
      phase: "prepare",
      status: "failed",
    });
    expect(sends).toBe(0);
  });

  it("gives a later step the receipt of an earlier tx step", async function () {
    let seen: Hash | undefined;
    const readFirstReceipt = function ({ receipts }: Ctx) {
      seen = receipts.first?.transactionHash;
      return { hash: seen };
    };
    const definition = defineFlow({
      initial: "first",
      steps: {
        first: {
          kind: "tx",
          next: "second",
          send: ({ walletClient: client }) => sendTo({ client, to: other }),
        },
        second: {
          before: readFirstReceipt,
          kind: "tx",
          send: ({ walletClient: client }) =>
            sendTo({ client, gas: 50_000n, to: target }),
        },
      },
      type: "receipts",
      validate,
    });
    const flow = start(definition);
    await minePending(flow, "first#0");
    await minePending(flow, "second#0");
    const final = await settledOf(flow);
    const first = final.path[0]!.state;
    expect(first.status).toBe("succeeded");
    expect(seen).toBe(first.status === "succeeded" ? first.hash : "none");
    const receipt = await getTransactionReceipt(publicClient, { hash: seen! });
    expect(receipt.to).toBe(other);
    expect(final.results.second).toEqual({ hash: seen });
  });
});
