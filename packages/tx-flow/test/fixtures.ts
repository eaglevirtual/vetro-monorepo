import { TEST_ADDRESS } from "@hemilabs/anvil-fork-setup/utils";
import type { Hash, Transaction, TransactionReceipt } from "viem";

import { FlowDisposedError } from "../src/errors.ts";
import type { FlowSnapshot, RunningFlow, StepKind } from "../src/types.ts";

export const account = TEST_ADDRESS;

export const settledOf = <Input, Results>(flow: RunningFlow<Input, Results>) =>
  new Promise<ReturnType<typeof flow.getSnapshot>>(function (resolve, reject) {
    const events = flow as unknown as RunningFlow;
    const check = function () {
      const snapshot = flow.getSnapshot();
      if (snapshot.status === "succeeded" || snapshot.status === "abandoned") {
        resolve(snapshot);
      }
    };
    events.on("change", check);
    events.on("flow-disposed", () =>
      reject(new FlowDisposedError({ flowId: flow.getSnapshot().flowId })),
    );
    events.on("unexpected-error", (error) => reject(error));
    check();
  });

export const hashA: Hash = `0x${"a".repeat(64)}`;
export const hashB: Hash = `0x${"b".repeat(64)}`;
export const hashC: Hash = `0x${"c".repeat(64)}`;

export const createReceipt = ({
  hash = hashA,
  status = "success",
}: {
  hash?: Hash;
  status?: TransactionReceipt["status"];
} = {}): TransactionReceipt => ({
  blockHash: `0x${"1".repeat(64)}`,
  blockNumber: 12n,
  contractAddress: null,
  cumulativeGasUsed: 21_000n,
  effectiveGasPrice: 1_000_000_000n,
  from: account,
  gasUsed: 21_000n,
  logs: [],
  logsBloom: "0x00",
  status,
  to: account,
  transactionHash: hash,
  transactionIndex: 0,
  type: "eip1559",
});

export const createTransaction = (hash: Hash): Transaction => ({
  accessList: [],
  blockHash: `0x${"1".repeat(64)}`,
  blockNumber: 12n,
  chainId: 31337,
  from: account,
  gas: 21_000n,
  hash,
  input: "0x",
  maxFeePerGas: 2_000_000_000n,
  maxPriorityFeePerGas: 1_000_000_000n,
  nonce: 3,
  r: "0x1",
  s: "0x1",
  to: account,
  transactionIndex: 0,
  type: "eip1559",
  typeHex: "0x2",
  v: 0n,
  value: 0n,
  yParity: 0,
});

export const createSnapshot = function ({
  initial,
  input,
  kind = "tx",
  type = "test",
}: {
  initial: string;
  input: unknown;
  kind?: StepKind;
  type?: string;
}): FlowSnapshot {
  const current = `${initial}#0` as const;
  return {
    account,
    chainId: 31337,
    current,
    flowId: "flow-1",
    input,
    path: [{ key: current, kind, state: { status: "idle" }, stepId: initial }],
    results: {},
    status: "running",
    type,
  };
};
