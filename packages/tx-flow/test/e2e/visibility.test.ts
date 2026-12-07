import {
  createPublicClient,
  createWalletClient,
  custom,
  type Hash,
  http,
  parseGwei,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  dropTransaction,
  getTransactionCount,
  mine,
  sendTransaction,
} from "viem/actions";
import { foundry } from "viem/chains";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { deserialize, serialize } from "../../src/codec.ts";
import { defineFlow } from "../../src/defineFlow.ts";
import { engine } from "../../src/engine.ts";
import type { RunningFlow, StepState, WalletClient } from "../../src/types.ts";
import { settledOf } from "../fixtures.ts";

import {
  account,
  createAnvilPublicClient,
  mineBlock,
  pendingHash,
  pendingNonce,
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

type PendingState = Extract<StepState, { status: "pending" }>;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const inner = http(rpcUrl)({ chain: foundry, retryCount: 0 });

// A transport on which no RPC knows the hashes in `hidden` by hash. With
// `pendingReads: "never"`, a read by hash never settles.
const createTransport = ({
  hidden,
  hideReceipts,
  pendingReads = "null",
}: {
  hidden: Set<string>;
  hideReceipts?: { value: boolean };
  pendingReads?: "never" | "null";
}) =>
  custom(
    {
      async request(args: { method: string; params?: unknown[] }) {
        const [first] = args.params ?? [];
        if (
          args.method === "eth_getTransactionReceipt" &&
          hideReceipts?.value &&
          hidden.has(String(first).toLowerCase())
        ) {
          return null;
        }
        if (args.method === "eth_getTransactionByHash") {
          if (pendingReads === "never") {
            return new Promise(() => undefined);
          }
          if (hidden.has(String(first).toLowerCase())) {
            return null;
          }
        }
        const result = await inner.request(args as never);
        if (args.method === "eth_sendTransaction") {
          hidden.add(String(result).toLowerCase());
        }
        return result;
      },
    },
    { retryCount: 0 },
  );

const createClients = function (
  options: Omit<Parameters<typeof createTransport>[0], "hidden"> = {},
) {
  const hidden = new Set<string>();
  const transport = createTransport({ hidden, ...options });
  return {
    hidden,
    publicClient: createPublicClient({
      chain: foundry,
      pollingInterval: 30,
      transport,
    }),
    wallet: createWalletClient({
      account: account.address,
      chain: foundry,
      transport,
    }),
  };
};

const replaceNow = async function (client: WalletClient) {
  const nonce =
    (await getTransactionCount(client, {
      address: account.address,
      blockTag: "pending",
    })) - 1;
  return sendTransaction(walletClient, {
    data: "0xaaaa",
    gas: 50_000n,
    maxFeePerGas: parseGwei("20"),
    maxPriorityFeePerGas: parseGwei("10"),
    nonce,
    to: target,
  });
};

const createDefinition = ({
  lostAfterMs,
  onSend = () => undefined,
  replace,
}: {
  lostAfterMs?: number;
  onSend?: () => void;
  replace?: (client: WalletClient) => Promise<Hash>;
}) =>
  defineFlow({
    initial: "deposit",
    lostAfterMs,
    steps: {
      deposit: {
        kind: "tx",
        async send({ walletClient: client }) {
          onSend();
          const hash = await sendTransaction(client, {
            data: "0xaaaa",
            gas: 50_000n,
            maxFeePerGas: parseGwei("2"),
            maxPriorityFeePerGas: parseGwei("1"),
            to: target,
          });
          await replace?.(client);
          return hash;
        },
      },
    },
    type: "visibility",
    validate,
  });

const mineUntilNotRunning = async function (flow: RunningFlow) {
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

describe("a transaction that no RPC knows by hash", function () {
  it("becomes lost after lostAfterMs when a replacement used its nonce, and a recheck ends lost again", async function () {
    const { publicClient, wallet } = createClients();
    const flow = engine.start(
      createDefinition({ lostAfterMs: 500, replace: replaceNow }),
      {
        clients: {
          public: { [foundry.id]: publicClient },
          wallet: { [foundry.id]: wallet },
        },
        flowId: "v",
        input: { amount: 1n },
      },
    );
    await waitFor(() => pendingHash(flow, "deposit#0") !== undefined);
    expect(stateOf(flow, "deposit#0")).not.toHaveProperty("nonce");
    await mineUntilNotRunning(flow);
    expect(stateOf(flow, "deposit#0")).toMatchObject({
      error: { code: "receipt-timeout" },
      status: "lost",
    });
    expect(flow.getSnapshot()).toMatchObject({ retry: "recheck" });
    expect(flow.can({ type: "abandon" })).toBe(true);

    expect(flow.send({ type: "retry" })).toBe(true);
    await mineUntilNotRunning(flow);
    expect(stateOf(flow, "deposit#0")?.status).toBe("lost");
  });

  it("succeeds on a recheck when the receipt of the hash appears", async function () {
    const hideReceipts = { value: true };
    const { publicClient, wallet } = createClients({ hideReceipts });
    const flow = engine.start(createDefinition({ lostAfterMs: 500 }), {
      clients: {
        public: { [foundry.id]: publicClient },
        wallet: { [foundry.id]: wallet },
      },
      flowId: "v",
      input: { amount: 1n },
    });
    await waitFor(() => pendingHash(flow, "deposit#0") !== undefined);
    const hash = pendingHash(flow, "deposit#0")!;
    await mineUntilNotRunning(flow);
    expect(stateOf(flow, "deposit#0")).toMatchObject({
      error: { code: "receipt-timeout" },
      hash,
      status: "lost",
    });

    hideReceipts.value = false;
    expect(flow.send({ type: "retry" })).toBe(true);
    const final = await settledOf(flow);
    expect(final.path[0]!.state).toMatchObject({ hash, status: "succeeded" });
  });
});

describe("the signed transaction read", function () {
  it("puts the hash into the snapshot at once when the wallet read never settles, and a resume tracks it without a new send", async function () {
    let sends = 0;
    const { publicClient, wallet } = createClients({ pendingReads: "never" });
    const definition = createDefinition({
      onSend: () => sends++,
    });
    const flow = engine.start(definition, {
      clients: {
        public: { [foundry.id]: publicClient },
        wallet: { [foundry.id]: wallet },
      },
      flowId: "s",
      input: { amount: 1n },
    });
    await waitFor(() => pendingHash(flow, "deposit#0") !== undefined, 1000);
    const saved = serialize(flow.getSnapshot());
    flow.dispose();
    const resumed = engine.resume(definition, {
      clients: {
        public: { [foundry.id]: publicClient },
        wallet: { [foundry.id]: wallet },
      },
      snapshot: deserialize(saved),
    });
    await mineBlock();
    const final = await settledOf(resumed);
    expect(final.path[0]!.state.status).toBe("succeeded");
    expect(sends).toBe(1);
  });

  it("does not use the nonce of a transaction that a different account sent", async function () {
    const other = privateKeyToAccount(
      "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
    );
    const otherWallet = createWalletClient({
      account: other,
      chain: foundry,
      transport: http(rpcUrl),
    });
    const flow = engine.start(
      defineFlow({
        initial: "relay",
        steps: {
          relay: {
            kind: "tx",
            send: () =>
              sendTransaction(otherWallet, {
                gas: 50_000n,
                maxFeePerGas: parseGwei("2"),
                maxPriorityFeePerGas: parseGwei("1"),
                to: target,
              }),
          },
        },
        type: "relay",
        validate,
      }),
      {
        clients: {
          public: { [foundry.id]: createAnvilPublicClient() },
          wallet: { [foundry.id]: walletClient },
        },
        flowId: "r",
        input: { amount: 1n },
      },
    );
    await waitFor(() => pendingHash(flow, "relay#0") !== undefined);
    await sleep(200);
    expect(stateOf(flow, "relay#0")).toMatchObject({ status: "pending" });
    expect(stateOf(flow, "relay#0")).not.toHaveProperty("nonce");
    await mineBlock();
    expect((await settledOf(flow)).status).toBe("succeeded");
  });
});

describe("a replacement after a resume", function () {
  const startAndReplace = async function () {
    const definition = defineFlow({
      initial: "deposit",
      steps: {
        deposit: {
          kind: "tx",
          send: ({ walletClient: client }) =>
            sendTo({ client, gas: 50_000n, to: target }),
        },
      },
      type: "search",
      validate,
    });
    const flow = engine.start(definition, {
      clients: {
        public: { [foundry.id]: createAnvilPublicClient() },
        wallet: { [foundry.id]: walletClient },
      },
      flowId: "q",
      input: { amount: 1n },
    });
    await waitFor(() => pendingNonce(flow, "deposit#0") !== undefined);
    const snapshot = flow.getSnapshot();
    flow.dispose();
    const pending = snapshot.path[0]!.state as PendingState;
    await dropTransaction(testClient, { hash: pending.hash });
    const faster = await sendTransaction(walletClient, {
      gas: 50_000n,
      maxFeePerGas: parseGwei("20"),
      maxPriorityFeePerGas: parseGwei("10"),
      nonce: pending.nonce,
      to: target,
    });
    await mineBlock();
    return { definition, faster, pending, snapshot };
  };

  it("finds a speed up that was included more than 256 blocks before a resume", async function () {
    const { definition, faster, snapshot } = await startAndReplace();
    await mine(testClient, { blocks: 300 });
    const resumed = engine.resume(definition, {
      clients: {
        public: { [foundry.id]: createAnvilPublicClient() },
        wallet: { [foundry.id]: walletClient },
      },
      snapshot,
    });
    const final = await settledOf(resumed);
    expect(final.path[0]!.state).toMatchObject({
      hash: faster,
      status: "succeeded",
    });
  });
});
