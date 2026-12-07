import { TEST_PRIVATE_KEY } from "@hemilabs/anvil-fork-setup/utils";
import { type ChildProcess, spawn } from "node:child_process";
import {
  type Address,
  createPublicClient,
  createTestClient,
  createWalletClient,
  http,
  parseGwei,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { getChainId, mine, sendTransaction, setCode } from "viem/actions";
import { foundry } from "viem/chains";

import type { RunningFlow, WalletClient } from "../../src/types.ts";

const port = 8600 + Number(process.env.VITEST_POOL_ID ?? 0);
export const rpcUrl = `http://127.0.0.1:${port}`;

export const account = privateKeyToAccount(TEST_PRIVATE_KEY);
export const target: Address = "0x00000000000000000000000000000000000000aa";
export const other: Address = "0x00000000000000000000000000000000000000bb";

export const createAnvilPublicClient = () =>
  createPublicClient({
    chain: foundry,
    pollingInterval: 30,
    transport: http(rpcUrl),
  });

export const publicClient = createAnvilPublicClient();
export const walletClient = createWalletClient({
  account,
  chain: foundry,
  transport: http(rpcUrl),
});
export const testClient = createTestClient({
  chain: foundry,
  mode: "anvil",
  transport: http(rpcUrl),
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const waitFor = async function (check: () => boolean, ms = 4000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) {
      throw new Error("Timed out");
    }
    await sleep(15);
  }
};

export const mineBlock = () => mine(testClient, { blocks: 1 });

export const setReverts = (reverts: boolean) =>
  setCode(testClient, {
    address: target,
    bytecode: reverts ? "0x5f5ffd" : "0x00",
  });

export const sendTo = ({
  client = walletClient,
  gas,
  to,
}: {
  client?: WalletClient;
  gas?: bigint;
  to: Address;
}) =>
  sendTransaction(client, {
    gas,
    maxFeePerGas: parseGwei("2"),
    maxPriorityFeePerGas: parseGwei("1"),
    to,
  });

export const record = function (flow: RunningFlow) {
  const log: string[] = [];
  flow.on("change", function (_snapshot, change) {
    if (change.kind === "step") {
      log.push(`${change.key}:${change.to}`);
    } else if (change.kind === "flow") {
      log.push(`flow:${change.to}`);
    }
  });
  return log;
};

export const currentState = function (flow: RunningFlow) {
  const snapshot = flow.getSnapshot();
  return snapshot.status === "succeeded"
    ? undefined
    : snapshot.path.find((visit) => visit.key === snapshot.current)?.state;
};

export const stateOf = (flow: RunningFlow, key: string) =>
  flow.getSnapshot().path.find((visit) => visit.key === key)?.state;

export const pendingHash = function (flow: RunningFlow, key: string) {
  const state = stateOf(flow, key);
  return state?.status === "pending" ? state.hash : undefined;
};

export const pendingNonce = function (flow: RunningFlow, key: string) {
  const state = stateOf(flow, key);
  return state?.status === "pending" ? state.nonce : undefined;
};

export const startAnvil = async function () {
  const anvil: ChildProcess = spawn("anvil", [
    "--port",
    String(port),
    "--no-mining",
    "--silent",
  ]);
  const start = Date.now();
  while (Date.now() - start < 10_000) {
    try {
      await getChainId(publicClient);
      return () => anvil.kill();
    } catch {
      await sleep(50);
    }
  }
  anvil.kill();
  throw new Error("anvil did not start");
};
