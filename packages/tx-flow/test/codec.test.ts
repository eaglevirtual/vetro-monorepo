import { describe, expect, it } from "vitest";

import { deserialize, serialize } from "../src/codec.ts";
import { FlowError } from "../src/errors.ts";
import type { FlowSnapshot } from "../src/types.ts";

import {
  account,
  createReceipt,
  createTransaction,
  hashA,
  hashB,
} from "./fixtures.ts";

describe("codec", function () {
  it("keeps the code of a FlowError", function () {
    const error = new FlowError({ code: "receipt-timeout", message: "x" });
    const restored = deserialize(
      serialize({
        account,
        chainId: 1,
        current: "a#0",
        flowId: "f",
        input: {},
        path: [
          {
            key: "a#0",
            kind: "tx",
            state: { error, hash: hashA, status: "lost" },
            stepId: "a",
          },
        ],
        results: {},
        retry: "recheck",
        status: "paused",
        type: "t",
      }),
    );
    expect(restored.path[0]!.state).toMatchObject({
      error: { code: "receipt-timeout", message: "x", name: "FlowError" },
    });
  });

  it("restores bigints, receipts, transactions and errors", function () {
    const error = Object.assign(new Error("user rejected"), {
      name: "UserRejectedRequestError",
    });
    const snapshot: FlowSnapshot = {
      account,
      chainId: 1,
      current: "deposit#0",
      flowId: "f",
      input: { amount: 12345678901234567890n, nested: [1n, "x"] },
      path: [
        {
          key: "approve#0",
          kind: "tx",
          state: { hash: hashA, receipt: createReceipt(), status: "succeeded" },
          stepId: "approve",
        },
        {
          key: "deposit#0",
          kind: "tx",
          state: {
            hash: hashA,
            receipt: createReceipt({ hash: hashB }),
            status: "replaced",
            transaction: createTransaction(hashB),
          },
          stepId: "deposit",
        },
        {
          key: "deposit#1",
          kind: "tx",
          state: { error, status: "rejected" },
          stepId: "deposit",
        },
      ],
      results: { approve: { allowance: 7n } },
      retry: "resend",
      status: "paused",
      type: "t",
    };

    const restored = deserialize(serialize(snapshot));

    expect(restored).toEqual(snapshot);
    const state = restored.path[2]!.state;
    expect(state.status === "rejected" && state.error).toBeInstanceOf(Error);
    expect(state.status === "rejected" && state.error.name).toBe(
      "UserRejectedRequestError",
    );
    expect(restored.results).toEqual({ approve: { allowance: 7n } });
  });
});
