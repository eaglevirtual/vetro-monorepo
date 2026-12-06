import { createPublicClient, createWalletClient, custom } from "viem";
import { foundry } from "viem/chains";
import { describe, expect, it } from "vitest";

import { defineFlow } from "../src/defineFlow.ts";
import { engine } from "../src/engine.ts";
import { FlowError, MaxVisitsError } from "../src/errors.ts";
import type { FlowSnapshot, Visit } from "../src/types.ts";

import { account, createReceipt, hashA } from "./fixtures.ts";

const transport = custom(
  {
    async request({ method }: { method: string }) {
      if (method === "eth_chainId") {
        return "0x7a69";
      }
      throw new Error(`No ${method}`);
    },
  },
  { retryCount: 0 },
);
const publicClient = createPublicClient({ chain: foundry, transport });
const walletClient = createWalletClient({ account, chain: foundry, transport });

const definition = defineFlow({
  initial: "terms",
  steps: {
    deliver: { kind: "gate" },
    deposit: { kind: "tx", next: "deliver", send: async () => hashA },
    terms: { kind: "sign", next: "deposit", sign: async () => "0x" },
  },
  type: "t",
  validate: () => undefined,
});

const signed: Visit = {
  key: "terms#0",
  kind: "sign",
  state: { signature: "0x", status: "signed" },
  stepId: "terms",
};

const deposited: Visit = {
  key: "deposit#0",
  kind: "tx",
  state: { hash: hashA, receipt: createReceipt(), status: "succeeded" },
  stepId: "deposit",
};

const completed: Visit = {
  key: "deliver#0",
  kind: "gate",
  state: { status: "completed" },
  stepId: "deliver",
};

const pending: Visit = {
  key: "deposit#0",
  kind: "tx",
  state: { hash: hashA, history: [], since: 1, status: "pending" },
  stepId: "deposit",
};

const base: Omit<FlowSnapshot, "current" | "path" | "status"> = {
  account,
  chainId: foundry.id,
  flowId: "f",
  input: {},
  results: {},
  type: "t",
};

const resume = (snapshot: FlowSnapshot) => () =>
  engine.resume(definition, {
    clients: {
      public: { [foundry.id]: publicClient },
      wallet: { [foundry.id]: walletClient },
    },
    snapshot,
  });

describe("resume checks the snapshot", function () {
  it("refuses a paused flow whose transaction is still pending, so a retry cannot send it again", function () {
    expect(
      resume({
        ...base,
        current: "deposit#0",
        path: [signed, pending],
        retry: "resend",
        status: "paused",
      }),
    ).toThrow(
      'The snapshot is not valid: a paused flow cannot have a current step with the status "pending"',
    );
  });

  it("refuses a paused flow whose retry mode does not match the step status", function () {
    expect(
      resume({
        ...base,
        current: "deposit#0",
        path: [
          signed,
          {
            ...pending,
            kind: "tx",
            state: { error: new Error("lost"), hash: hashA, status: "lost" },
          },
        ],
        retry: "resend",
        status: "paused",
      }),
    ).toThrow(
      'The snapshot is not valid: a paused flow cannot have a current step with the status "lost"',
    );
  });

  it("refuses a running flow whose current step is done", function () {
    expect(
      resume({
        ...base,
        current: "deposit#0",
        path: [
          signed,
          {
            ...pending,
            kind: "tx",
            state: {
              hash: hashA,
              receipt: createReceipt(),
              status: "succeeded",
            },
          },
        ],
        status: "running",
      }),
    ).toThrow(
      'The snapshot is not valid: a running flow cannot have a current step with the status "succeeded"',
    );
  });

  it("refuses a waiting flow whose current step is not a waiting gate", function () {
    expect(
      resume({
        ...base,
        current: "deposit#0",
        path: [signed, pending],
        status: "waiting",
      }),
    ).toThrow(
      'The snapshot is not valid: a waiting flow cannot have a current step with the status "pending"',
    );
  });

  it("refuses an earlier visit that is not done", function () {
    expect(
      resume({
        ...base,
        current: "deposit#0",
        path: [
          { ...signed, kind: "sign", state: { status: "signing" } },
          pending,
        ],
        status: "running",
      }),
    ).toThrow('The snapshot is not valid: the visit "terms#0" is not done');
  });

  it("refuses a visit whose kind is not the kind of its step", function () {
    expect(
      resume({
        ...base,
        current: "deposit#0",
        path: [
          signed,
          { ...pending, key: "deliver#0", kind: "tx", stepId: "deliver" },
        ],
        status: "running",
      }),
    ).toThrow(
      'The snapshot is not valid: the visit "deliver#0" is not a gate step',
    );
  });

  it("refuses a status that the kind of the step cannot have", function () {
    const gatePending = {
      key: "deliver#0",
      kind: "gate",
      state: pending.state,
      stepId: "deliver",
    } as unknown as Visit;
    expect(
      resume({
        ...base,
        current: "deliver#0",
        path: [
          signed,
          {
            ...pending,
            kind: "tx",
            state: {
              hash: hashA,
              receipt: createReceipt(),
              status: "succeeded",
            },
          },
          gatePending,
        ],
        status: "running",
      }),
    ).toThrow(
      'The snapshot is not valid: a gate step cannot have the status "pending"',
    );
  });

  it("refuses a current key that is not the last visit", function () {
    expect(
      resume({
        ...base,
        current: "terms#0",
        path: [signed, pending],
        status: "running",
      }),
    ).toThrow(
      'The snapshot is not valid: the current visit "terms#0" is not the last visit',
    );
  });

  it("accepts a done step paused by a failed definition, with no retry", function () {
    const error = new FlowError({
      code: "definition-failed",
      message: "The next step failed",
    });
    const paused = resume({
      ...base,
      current: "terms#0",
      error,
      path: [signed],
      retry: "none",
      status: "paused",
    })();
    expect(paused.can({ type: "retry" })).toBe(false);
    paused.dispose();
    expect(
      resume({
        ...base,
        current: "terms#0",
        error,
        path: [signed],
        retry: "resend",
        status: "paused",
      }),
    ).toThrow(
      'The snapshot is not valid: a paused flow cannot have a current step with the status "signed"',
    );
  });

  it("resumes a paused flow whose step status matches its retry mode", function () {
    const flow = resume({
      ...base,
      current: "deposit#0",
      path: [
        signed,
        {
          ...pending,
          kind: "tx",
          state: { error: new Error("no"), status: "rejected" },
        },
      ],
      retry: "resend",
      status: "paused",
    })();
    expect(flow.can({ type: "retry" })).toBe(true);
    flow.dispose();
  });

  it("refuses a visit of a step that the previous step cannot go to", function () {
    expect(
      resume({
        ...base,
        current: "deposit#1",
        path: [signed, deposited, { ...pending, key: "deposit#1" }],
        status: "running",
      }),
    ).toThrow(
      'The snapshot is not valid: the step "deposit" cannot go to the step "deposit"',
    );
  });

  it("refuses a visit after a step that has no next step", function () {
    expect(
      resume({
        ...base,
        current: "deliver#1",
        path: [
          signed,
          deposited,
          completed,
          { ...completed, key: "deliver#1", state: { status: "idle" } },
        ],
        status: "running",
      }),
    ).toThrow(
      'The snapshot is not valid: the step "deliver" cannot go to the step "deliver"',
    );
  });

  it("refuses two visits with the same key, and a skipped visit number", function () {
    const path = (key: Visit["key"]) => [
      signed,
      { ...signed, key, state: { status: "idle" } } as Visit,
    ];
    const loop = {
      ...base,
      current: "terms#0" as const,
      status: "running" as const,
    };
    expect(resume({ ...loop, path: path("terms#0") })).toThrow(
      'The snapshot is not valid: the visit "terms#0" is not visit 1 of a step',
    );
    expect(
      resume({ ...loop, current: "terms#2", path: path("terms#2") }),
    ).toThrow(
      'The snapshot is not valid: the visit "terms#2" is not visit 1 of a step',
    );
  });

  it("refuses a state with no required field", function () {
    const { hash: _hash, ...noHash } = pending.state as { hash: string };
    expect(
      resume({
        ...base,
        current: "deposit#0",
        path: [signed, { ...pending, state: noHash } as Visit],
        status: "running",
      }),
    ).toThrow(
      'The snapshot is not valid: the state of the visit "deposit#0" is not complete',
    );
  });

  it("refuses a succeeded flow that ends at a step with a next step", function () {
    expect(resume({ ...base, path: [signed], status: "succeeded" })).toThrow(
      "The snapshot is not valid: a succeeded flow must end at a step with no next step",
    );
  });

  it("accepts a step whose id is the name of an Object property", function () {
    const flow = engine.resume(
      defineFlow({
        initial: "constructor",
        steps: { constructor: { kind: "gate" } },
        type: "t",
        validate: () => undefined,
      }),
      {
        clients: {
          public: { [foundry.id]: publicClient },
          wallet: { [foundry.id]: walletClient },
        },
        snapshot: {
          ...base,
          path: [{ ...completed, key: "constructor#0", stepId: "constructor" }],
          status: "succeeded",
        },
      },
    );
    expect(flow.getSnapshot().status).toBe("succeeded");
    flow.dispose();
  });
});

describe("resume checks the limit of visits", function () {
  const loopFlow = defineFlow({
    initial: "claim",
    maxVisits: 1,
    steps: {
      claim: { kind: "tx", next: () => "claim", send: async () => hashA },
    },
    type: "loop",
    validate: () => undefined,
  });
  const claimed: Visit = {
    key: "claim#0",
    kind: "tx",
    state: { hash: hashA, receipt: createReceipt(), status: "succeeded" },
    stepId: "claim",
  };
  const overLimit: Visit = {
    key: "claim#1",
    kind: "tx",
    state: {
      error: new MaxVisitsError({ maxVisits: 1, stepId: "claim" }),
      phase: "prepare",
      status: "failed",
    },
    stepId: "claim",
  };
  const resumeLoop = (snapshot: FlowSnapshot) => () =>
    engine.resume(loopFlow, {
      clients: {
        public: { [foundry.id]: publicClient },
        wallet: { [foundry.id]: walletClient },
      },
      snapshot,
    });
  const atLimit = {
    ...base,
    current: "claim#1" as const,
    path: [claimed, overLimit],
    type: "loop",
  };

  it("refuses a retry for the visit over the limit, so the step cannot run again", function () {
    expect(
      resumeLoop({ ...atLimit, retry: "resend", status: "paused" }),
    ).toThrow(
      'The snapshot is not valid: only the visit over the limit of 1 visits can pause with retry "none"',
    );
  });

  it("accepts the visit over the limit with no retry", function () {
    const flow = resumeLoop({ ...atLimit, retry: "none", status: "paused" })();
    expect(flow.can({ type: "retry" })).toBe(false);
    flow.dispose();
  });
});
