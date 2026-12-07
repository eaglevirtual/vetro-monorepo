import {
  createPublicClient,
  createWalletClient,
  custom,
  http,
  parseGwei,
} from "viem";
import {
  dropTransaction,
  getTransactionReceipt,
  sendTransaction,
} from "viem/actions";
import { foundry } from "viem/chains";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { defineFlow } from "../../src/defineFlow.ts";
import { engine } from "../../src/engine.ts";
import type { RunningFlow, StepState, WalletClient } from "../../src/types.ts";
import { settledOf } from "../fixtures.ts";

import {
  account,
  createAnvilPublicClient,
  mineBlock,
  other,
  pendingHash,
  rpcUrl,
  sendTo,
  startAnvil,
  stateOf,
  target,
  testClient,
  waitFor,
  walletClient,
} from "./helpers.ts";

type Input = { amount: bigint };
const validate = (input: Input) => (input.amount > 0n ? undefined : "No");

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Filter = {
  calls: string[];
  failReceiptsUntil: number;
  hidden: Set<string>;
};

const createFilteredClient = function (
  filter: Filter = { calls: [], failReceiptsUntil: 0, hidden: new Set() },
) {
  const inner = http(rpcUrl)({ chain: foundry, retryCount: 0 });
  const isHidden = (hash: unknown) =>
    typeof hash === "string" && filter.hidden.has(hash.toLowerCase());
  const transport = custom(
    {
      async request(args: { method: string; params?: unknown[] }) {
        filter.calls.push(args.method);
        const [first] = args.params ?? [];
        if (args.method === "eth_getTransactionReceipt") {
          if (Date.now() < filter.failReceiptsUntil) {
            throw new Error("upstream 520");
          }
          if (isHidden(first)) {
            return null;
          }
        }
        if (args.method === "eth_getTransactionByHash" && isHidden(first)) {
          return null;
        }
        return inner.request(args as never);
      },
    },
    { retryCount: 0 },
  );
  const client = createPublicClient({
    chain: foundry,
    pollingInterval: 30,
    transport,
  });
  return { client, filter, transport };
};

const settledOrPaused = (flow: RunningFlow) =>
  waitFor(() => flow.getSnapshot().status !== "running", 8000);

const mineUntilSettledOrPaused = async function (flow: RunningFlow) {
  for (let blocks = 0; flow.getSnapshot().status === "running"; blocks++) {
    if (blocks > 40) {
      throw new Error("The flow is still running");
    }
    await mineBlock();
    await sleep(100);
  }
};

let stopAnvil: () => void;

beforeAll(async function () {
  stopAnvil = await startAnvil();
});

afterAll(() => stopAnvil());

beforeEach(() => mineBlock());

describe("tracker reads", function () {
  const startDeposit = (publicClient: ReturnType<typeof createPublicClient>) =>
    engine.start(
      defineFlow({
        initial: "deposit",
        steps: {
          deposit: {
            kind: "tx",
            send: ({ walletClient: client }) =>
              sendTo({ client, gas: 50_000n, to: target }),
          },
        },
        type: "reads",
        validate,
      }),
      {
        clients: {
          public: { [foundry.id]: publicClient },
          wallet: { [foundry.id]: walletClient },
        },
        flowId: "t",
        input: { amount: 1n },
      },
    );

  it("keeps an included transaction pending while the receipt reads fail, then succeeds", async function () {
    const { client, filter } = createFilteredClient();
    const flow = startDeposit(client);
    await waitFor(() => pendingHash(flow, "deposit#0") !== undefined);
    filter.failReceiptsUntil = Date.now() + 1500;
    await mineBlock();
    await sleep(1000);
    expect(stateOf(flow, "deposit#0")?.status).toBe("pending");
    expect((await settledOf(flow)).status).toBe("succeeded");
  });

  it("sends no RPC request after dispose", async function () {
    const { client, filter } = createFilteredClient();
    const flow = startDeposit(client);
    await waitFor(() => pendingHash(flow, "deposit#0") !== undefined);
    await sleep(100);
    flow.dispose();
    await sleep(100);
    filter.calls.length = 0;
    await mineBlock();
    await sleep(500);
    expect(filter.calls).toEqual([]);
  });

  it("gives replaced after a resume when the call is unknown and another transaction used the nonce", async function () {
    const flow = startDeposit(createAnvilPublicClient());
    await waitFor(function () {
      const state = stateOf(flow, "deposit#0");
      return state?.status === "pending" && state.call !== undefined;
    });
    const snapshot = flow.getSnapshot();
    flow.dispose();
    const pending = snapshot.path[0]!.state as Extract<
      StepState,
      { status: "pending" }
    >;
    await dropTransaction(testClient, { hash: pending.hash });
    await sendTransaction(walletClient, { nonce: pending.nonce, to: other });
    const { call, ...withoutCall } = pending;
    expect(call).toBeDefined();
    const resumed = engine.resume(
      defineFlow({
        initial: "deposit",
        steps: {
          deposit: {
            kind: "tx",
            send: ({ walletClient: client }) =>
              sendTo({ client, gas: 50_000n, to: target }),
          },
        },
        type: "reads",
        validate,
      }),
      {
        clients: {
          public: { [foundry.id]: createAnvilPublicClient() },
          wallet: { [foundry.id]: walletClient },
        },
        snapshot: {
          ...snapshot,
          path: [{ ...snapshot.path[0]!, kind: "tx", state: withoutCall }],
        },
      },
    );
    await mineUntilSettledOrPaused(resumed);
    expect(stateOf(resumed, "deposit#0")?.status).toBe("replaced");
  });
});

describe("wallet checks", function () {
  it("fails in the prepare phase when the wallet has a different account", async function () {
    const base = http(rpcUrl)({ chain: foundry });
    const wrongAccountWallet = createWalletClient({
      account: account.address,
      chain: foundry,
      transport: custom({
        request: (args: { method: string }) =>
          args.method === "eth_accounts"
            ? Promise.resolve([other])
            : base.request(args as never),
      }),
    });
    let sends = 0;
    const flow = engine.start(
      defineFlow({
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
        type: "account",
        validate,
      }),
      {
        clients: {
          public: { [foundry.id]: createAnvilPublicClient() },
          wallet: { [foundry.id]: wrongAccountWallet },
        },
        flowId: "w",
        input: { amount: 1n },
      },
    );
    await settledOrPaused(flow);
    expect(stateOf(flow, "deposit#0")).toMatchObject({
      error: {
        message: `The wallet account is not ${account.address}, the account of the flow`,
      },
      phase: "prepare",
      status: "failed",
    });
    expect(sends).toBe(0);
  });
});

describe("a JSON-RPC wallet account", function () {
  const createJsonRpcWallet = (
    transport: ReturnType<typeof createFilteredClient>["transport"],
  ) =>
    createWalletClient({
      account: account.address,
      chain: foundry,
      transport,
    });

  const startDataFlow = ({
    data,
    publicClient,
    wallet,
  }: {
    data: `0x${string}`;
    publicClient: ReturnType<typeof createPublicClient>;
    wallet: WalletClient;
  }) =>
    engine.start(
      defineFlow({
        initial: "deposit",
        steps: {
          deposit: {
            kind: "tx",
            send: ({ walletClient: client }) =>
              sendTransaction(client, {
                data,
                gas: 50_000n,
                maxFeePerGas: parseGwei("2"),
                maxPriorityFeePerGas: parseGwei("1"),
                to: target,
              }),
          },
        },
        type: "json-rpc",
        validate,
      }),
      {
        clients: {
          public: { [foundry.id]: publicClient },
          wallet: { [foundry.id]: wallet },
        },
        flowId: "j",
        input: { amount: 1n },
      },
    );

  const pendingNonceOf = function (flow: RunningFlow) {
    const state = stateOf(flow, "deposit#0");
    return state?.status === "pending" ? state.nonce : undefined;
  };

  const speedUp = async ({
    data,
    nonce,
  }: {
    data: `0x${string}`;
    nonce: number;
  }) =>
    sendTransaction(walletClient, {
      data,
      gas: 50_000n,
      maxFeePerGas: parseGwei("20"),
      maxPriorityFeePerGas: parseGwei("10"),
      nonce,
      to: target,
    });

  it("reads the nonce of the signed transaction and follows a speed up", async function () {
    const { client, transport } = createFilteredClient();
    const flow = startDataFlow({
      data: "0xaaaa",
      publicClient: client,
      wallet: createJsonRpcWallet(transport),
    });
    await waitFor(() => pendingNonceOf(flow) !== undefined);
    const faster = await speedUp({
      data: "0xaaaa",
      nonce: pendingNonceOf(flow)!,
    });
    await mineBlock();
    const final = await settledOf(flow);
    expect(final.path[0]!.state).toMatchObject({
      hash: faster,
      status: "succeeded",
    });
  });

  it("compares a speed up with the data that the wallet signed, not the data of the request", async function () {
    const { client, filter } = createFilteredClient();
    const inner = createFilteredClient(filter).transport;
    const editingTransport = custom(
      {
        request(args: { method: string; params?: unknown[] }) {
          if (args.method === "eth_sendTransaction") {
            const [request] = args.params as [{ data?: string }];
            return inner({ chain: foundry }).request({
              ...args,
              params: [{ ...request, data: "0xbbbb" }],
            } as never);
          }
          return inner({ chain: foundry }).request(args as never);
        },
      },
      { retryCount: 0 },
    );
    const flow = startDataFlow({
      data: "0xaaaa",
      publicClient: client,
      wallet: createWalletClient({
        account: account.address,
        chain: foundry,
        transport: editingTransport,
      }),
    });
    await waitFor(() => pendingNonceOf(flow) !== undefined);
    expect(stateOf(flow, "deposit#0")).toMatchObject({
      call: { data: "0xbbbb", to: target, value: 0n },
    });
    const faster = await speedUp({
      data: "0xbbbb",
      nonce: pendingNonceOf(flow)!,
    });
    await mineBlock();
    const final = await settledOf(flow);
    expect(final.path[0]!.state).toMatchObject({
      hash: faster,
      status: "succeeded",
    });
  });

  it("never takes an older pending transaction of the account as the result while the nonce is unknown", async function () {
    const filter: Filter = {
      calls: [],
      failReceiptsUntil: 0,
      hidden: new Set(),
    };
    const { client, transport } = createFilteredClient(filter);
    const older = await sendTransaction(walletClient, {
      gas: 50_000n,
      maxFeePerGas: parseGwei("2"),
      maxPriorityFeePerGas: parseGwei("1"),
      to: other,
    });
    const hidden = custom(
      {
        async request(args: { method: string; params?: unknown[] }) {
          const result = await transport({ chain: foundry }).request(
            args as never,
          );
          if (args.method === "eth_sendTransaction") {
            filter.hidden.add(String(result).toLowerCase());
          }
          return result;
        },
      },
      { retryCount: 0 },
    );
    const hiddenWallet = createWalletClient({
      account: account.address,
      chain: foundry,
      transport: hidden,
    });
    const tracked = startDataFlow({
      data: "0xaaaa",
      publicClient: client,
      wallet: hiddenWallet,
    });
    await waitFor(() => pendingHash(tracked, "deposit#0") !== undefined);
    const hash = pendingHash(tracked, "deposit#0")!;
    expect(stateOf(tracked, "deposit#0")).toMatchObject({ status: "pending" });
    expect(stateOf(tracked, "deposit#0")).not.toHaveProperty("nonce");
    for (let blocks = 0; blocks < 5; blocks++) {
      await mineBlock();
      await sleep(100);
    }
    expect((await getTransactionReceipt(client, { hash: older })).status).toBe(
      "success",
    );
    expect(stateOf(tracked, "deposit#0")).toMatchObject({
      hash,
      status: "pending",
    });
    expect(tracked.getSnapshot().status).toBe("running");

    filter.hidden.clear();
    await mineBlock();
    const final = await settledOf(tracked);
    expect(final.path[0]!.state).toMatchObject({ hash, status: "succeeded" });
  });
});
