import {
  type Chain,
  type Client,
  createPublicClient,
  createWalletClient,
  custom,
  type Hex,
} from "viem";
import { foundry, mainnet, optimism } from "viem/chains";
import { describe, expect, it, vi } from "vitest";

import { defineFlow } from "../src/defineFlow.ts";
import { engine } from "../src/engine.ts";
import type { FlowSnapshot, RunningFlow, StepContext } from "../src/types.ts";

import { account, createSnapshot, hashA } from "./fixtures.ts";

const signature: Hex = `0x${"1".repeat(130)}`;

const toHex = (id: number) => `0x${id.toString(16)}`;

const createWallet = function ({
  chain,
  initialChainId = chain.id,
}: {
  chain: Chain;
  initialChainId?: number;
}) {
  let current = initialChainId;
  const request = vi.fn(async function ({
    method,
    params,
  }: {
    method: string;
    params?: unknown;
  }) {
    if (method === "eth_chainId") {
      return toHex(current);
    }
    if (method === "eth_accounts") {
      return [account];
    }
    if (method === "wallet_switchEthereumChain") {
      const [{ chainId }] = params as [{ chainId: string }];
      current = Number(chainId);
      return null;
    }
    throw new Error(`No ${method}`);
  });
  // The app gives one wallet client for each chain, all on one connection.
  const clientOn = (other: Chain) =>
    createWalletClient({
      account,
      chain: other,
      transport: custom({ request }, { retryCount: 0 }),
    });
  return { client: clientOn(chain), clientOn, request };
};

const createPublic = (chain: Chain) =>
  createPublicClient({
    chain,
    transport: custom(
      {
        async request() {
          throw new Error("No RPC");
        },
      },
      { retryCount: 0 },
    ),
  });

type Input = { destination: number };
const validate = (input: Input) =>
  input.destination > 0 ? undefined : "No destination";

const waitForStatus = async function (
  flow: RunningFlow,
  statuses: FlowSnapshot["status"][],
) {
  await vi.waitFor(
    () => expect(statuses).toContain(flow.getSnapshot().status),
    { interval: 5, timeout: 4000 },
  );
};

describe("start from a step", function () {
  const definition = defineFlow({
    initial: "withdraw",
    steps: {
      finalize: { kind: "gate", skip: () => true },
      prove: { kind: "gate", next: "finalize", skip: () => true },
      withdraw: {
        kind: "tx",
        next: "prove",
        send: async () => hashA,
        skip: () => true,
      },
    },
    type: "withdrawal",
    validate,
  });
  const home = createWallet({ chain: foundry });

  it("starts at the step that the app gives, and runs the next steps", async function () {
    const flow = engine.start(definition, {
      clients: {
        public: { [foundry.id]: createPublic(foundry) },
        wallet: { [foundry.id]: home.client },
      },
      flowId: "f",
      from: "prove",
      input: { destination: foundry.id },
    });
    await waitForStatus(flow, ["succeeded"]);
    expect(flow.getSnapshot().path.map((visit) => visit.key)).toEqual([
      "prove#0",
      "finalize#0",
    ]);
  });

  it("throws for a step that the flow does not have", function () {
    expect(() =>
      engine.start(definition, {
        clients: {
          public: { [foundry.id]: createPublic(foundry) },
          wallet: { [foundry.id]: home.client },
        },
        flowId: "f",
        // @ts-expect-error "claim" is not a step of the flow
        from: "claim",
        input: { destination: foundry.id },
      }),
    ).toThrow('Flow "withdrawal" has no step "claim"');
  });
});

describe("steps on other chains", function () {
  const seen: { chainId: number; publicClient: Client; step: string }[] = [];
  const walletChains: number[] = [];
  const definition = defineFlow({
    initial: "terms",
    steps: {
      deliver: {
        before({ chainId, publicClients }: StepContext<Input>) {
          seen.push({
            chainId,
            publicClient: publicClients[chainId]!,
            step: "deliver",
          });
        },
        chainId: (input: Input) => input.destination,
        kind: "gate",
      },
      terms: {
        chainId: mainnet.id,
        kind: "sign",
        next: "deliver",
        async sign({ chainId, publicClients, walletClient }) {
          seen.push({
            chainId,
            publicClient: publicClients[chainId]!,
            step: "terms",
          });
          seen.push({
            chainId: optimism.id,
            publicClient: publicClients[optimism.id]!,
            step: "terms-reads-optimism",
          });
          walletChains.push(walletClient.chain.id);
          return signature;
        },
      },
    },
    type: "multichain",
    validate,
  });

  it("switches the wallet and uses the clients of the chain of each step", async function () {
    seen.length = 0;
    walletChains.length = 0;
    const home = createWallet({ chain: foundry });
    const mainnetPublic = createPublic(mainnet);
    const optimismPublic = createPublic(optimism);
    const flow = engine.start(definition, {
      chainId: foundry.id,
      clients: {
        public: {
          [foundry.id]: createPublic(foundry),
          [mainnet.id]: mainnetPublic,
          [optimism.id]: optimismPublic,
        },
        wallet: {
          [foundry.id]: home.client,
          [mainnet.id]: home.clientOn(mainnet),
        },
      },
      flowId: "f",
      input: { destination: optimism.id },
    });
    await waitForStatus(flow, ["waiting"]);
    expect(seen).toEqual([
      { chainId: mainnet.id, publicClient: mainnetPublic, step: "terms" },
      {
        chainId: optimism.id,
        publicClient: optimismPublic,
        step: "terms-reads-optimism",
      },
      { chainId: optimism.id, publicClient: optimismPublic, step: "deliver" },
    ]);
    expect(walletChains).toEqual([mainnet.id]);
    expect(home.request.mock.calls.map(([args]) => args)).toContainEqual(
      expect.objectContaining({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: toHex(mainnet.id) }],
      }),
    );
    expect(flow.getSnapshot().chainId).toBe(foundry.id);
  });

  it("does not switch the chain when the flow is abandoned while it reads the wallet chain", async function () {
    let resolveChainId: (chainId: string) => void = () => undefined;
    const request = vi.fn(function ({ method }: { method: string }) {
      if (method === "eth_chainId") {
        return new Promise<string>(function (resolve) {
          resolveChainId = resolve;
        });
      }
      return Promise.resolve(null);
    });
    const flow = engine.start(
      defineFlow({
        initial: "terms",
        steps: { terms: { kind: "sign", sign: async () => signature } },
        type: "abandon-on-chain-read",
        validate,
      }),
      {
        clients: {
          public: { [foundry.id]: createPublic(foundry) },
          wallet: {
            [foundry.id]: createWalletClient({
              account,
              chain: foundry,
              transport: custom({ request }, { retryCount: 0 }),
            }),
          },
        },
        flowId: "f",
        input: { destination: foundry.id },
      },
    );
    const methods = () => request.mock.calls.map(([args]) => args.method);
    await vi.waitFor(() => expect(methods()).toContain("eth_chainId"), {
      interval: 5,
    });
    expect(flow.send({ type: "abandon" })).toBe(true);
    resolveChainId(toHex(mainnet.id));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(methods()).not.toContain("wallet_switchEthereumChain");
  });

  it("throws at start when a step uses a chain that has no public client", function () {
    expect(() =>
      engine.start(definition, {
        clients: {
          public: { [foundry.id]: createPublic(foundry) },
          wallet: { [foundry.id]: createWallet({ chain: foundry }).client },
        },
        flowId: "f",
        input: { destination: optimism.id },
      }),
    ).toThrow(
      "The flow uses chain 10, but clients.public has no client for it",
    );
  });

  it("throws at start when a step sends on a chain that has no wallet client", function () {
    expect(() =>
      engine.start(definition, {
        clients: {
          public: {
            [foundry.id]: createPublic(foundry),
            [mainnet.id]: createPublic(mainnet),
            [optimism.id]: createPublic(optimism),
          },
          wallet: { [foundry.id]: createWallet({ chain: foundry }).client },
        },
        flowId: "f",
        input: { destination: optimism.id },
      }),
    ).toThrow(
      'The step "terms" sends on chain 1, but clients.wallet has no client for it',
    );
  });

  it("needs a chainId when the flow has wallet clients for more than one chain", function () {
    const wallet = createWallet({ chain: foundry });
    expect(() =>
      engine.start(definition, {
        clients: {
          public: { [foundry.id]: createPublic(foundry) },
          wallet: {
            [foundry.id]: wallet.client,
            [mainnet.id]: wallet.clientOn(mainnet),
          },
        },
        flowId: "f",
        input: { destination: optimism.id },
      }),
    ).toThrow("The flow needs a chainId, because clients.wallet has 2 clients");
  });

  it("resumes with the wallet on another chain", async function () {
    const waitOnHome = defineFlow({
      initial: "deliver",
      steps: {
        deliver: {
          before({ chainId, publicClients }: StepContext<Input>) {
            seen.push({
              chainId: 0,
              publicClient: publicClients[chainId]!,
              step: "resumed",
            });
          },
          kind: "gate",
        },
      },
      type: "home-wait",
      validate,
    });
    seen.length = 0;
    const homePublic = createPublic(foundry);
    const onMainnet = createWallet({ chain: mainnet });
    const flow = engine.resume(waitOnHome, {
      clients: {
        public: {
          [foundry.id]: homePublic,
          [mainnet.id]: createPublic(mainnet),
        },
        wallet: {
          [foundry.id]: onMainnet.clientOn(foundry),
          [mainnet.id]: onMainnet.client,
        },
      },
      snapshot: createSnapshot({
        initial: "deliver",
        input: { destination: foundry.id },
        kind: "gate",
        type: "home-wait",
      }),
    });
    await waitForStatus(flow, ["waiting"]);
    expect(seen).toEqual([
      { chainId: 0, publicClient: homePublic, step: "resumed" },
    ]);
  });
});
