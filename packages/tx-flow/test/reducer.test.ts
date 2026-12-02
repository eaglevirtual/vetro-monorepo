import type { Hex } from "viem";
import { describe, expect, it } from "vitest";

import { deserialize, serialize } from "../src/codec.ts";
import { defineFlow } from "../src/defineFlow.ts";
import { MaxVisitsError } from "../src/errors.ts";
import { loosen } from "../src/loosen.ts";
import {
  canAbandon,
  canRetry,
  currentVisit,
  type FlowEvent,
  reduce,
} from "../src/reducer.ts";
import type { FlowSnapshot, StepContext, StepState } from "../src/types.ts";

import {
  createReceipt,
  createSnapshot,
  createTransaction,
  hashA,
  hashB,
  hashC,
} from "./fixtures.ts";

type Input = { amount: bigint; route: "a" | "b" };
type Ctx = StepContext<Input>;

const validate = (input: Input) =>
  input.amount > 0n ? undefined : "Amount must be greater than 0";

const send = async () => hashA;
const readRoute = async ({ input }: Ctx) => input.route;
const readAllowance = async () => ({ allowance: 0n });

const createDefinition = (maxVisits?: number) =>
  defineFlow({
    initial: "mode",
    maxVisits,
    steps: {
      approve: {
        before: readAllowance,
        kind: "tx",
        next: "deposit",
        send,
        skip: ({ input }, { allowance }) => allowance >= input.amount,
      },
      claim: {
        kind: "tx",
        next: ({ visit }) => (visit < 2 ? "claim" : "done"),
        send,
      },
      deposit: { kind: "tx", send },
      mode: {
        before: readRoute,
        kind: "tx",
        next: (_ctx, { data }) => (data === "a" ? "approve" : "claim"),
        send,
        skip: () => true,
      },
    },
    type: "test",
    validate,
  });

const definition = loosen(createDefinition());

const apply = (snapshot: FlowSnapshot, ...events: FlowEvent[]) =>
  events.reduce(
    (state, event) => reduce({ definition, event, snapshot: state }),
    snapshot,
  );

const keyOf = function (snapshot: FlowSnapshot) {
  if (snapshot.status === "succeeded") {
    throw new Error("The flow has no current visit");
  }
  return snapshot.current;
};

const stateOf = function (snapshot: FlowSnapshot) {
  if (snapshot.status === "succeeded") {
    throw new Error("The flow has no current visit");
  }
  return currentVisit(snapshot).state;
};

const start = (route: Input["route"] = "a") =>
  createSnapshot({ initial: "mode", input: { amount: 5n, route } });

const atApprove = () =>
  apply(
    start("a"),
    { key: "mode#0", type: "step.start" },
    { data: "a", key: "mode#0", type: "tx.skipped" },
  );

const atApprovePreparing = () =>
  apply(atApprove(), { key: "approve#0", type: "step.start" });

const atApproveSigning = () =>
  apply(atApprovePreparing(), {
    data: { allowance: 0n },
    key: "approve#0",
    type: "tx.prepared",
  });

const atApprovePending = () =>
  apply(atApproveSigning(), {
    hash: hashA,
    key: "approve#0",
    now: 100,
    type: "tx.signed",
  });

const atDepositPending = () =>
  apply(
    atApprovePending(),
    {
      key: "approve#0",
      receipt: createReceipt(),
      type: "tx.included",
    },
    { key: "deposit#0", type: "step.start" },
    { data: undefined, key: "deposit#0", type: "tx.prepared" },
    { hash: hashB, key: "deposit#0", now: 200, type: "tx.signed" },
  );

const atSucceeded = () =>
  apply(atDepositPending(), {
    key: "deposit#0",
    receipt: createReceipt({ hash: hashB }),
    type: "tx.included",
  });

describe("reduce: tx steps", function () {
  it("moves idle to preparing on step.start", function () {
    expect(stateOf(atApprovePreparing())).toEqual({ status: "preparing" });
  });

  it("moves preparing to signing on tx.prepared and stores the data", function () {
    const snapshot = atApproveSigning();
    expect(stateOf(snapshot)).toEqual({ status: "signing" });
    expect(snapshot.results.approve).toEqual({ allowance: 0n });
  });

  it("moves preparing to skipped on tx.skipped, stores the data and goes to the next step", function () {
    const snapshot = apply(atApprovePreparing(), {
      data: { allowance: 10n },
      key: "approve#0",
      type: "tx.skipped",
    });
    expect(snapshot.path.map((visit) => [visit.key, visit.state])).toEqual([
      ["mode#0", { status: "skipped" }],
      ["approve#0", { status: "skipped" }],
      ["deposit#0", { status: "idle" }],
    ]);
    expect(snapshot.results.approve).toEqual({ allowance: 10n });
    expect(keyOf(snapshot)).toBe("deposit#0");
  });

  it("moves preparing to failed with phase prepare and pauses", function () {
    const error = new Error("no deposits");
    const snapshot = apply(atApprovePreparing(), {
      error,
      key: "approve#0",
      phase: "prepare",
      type: "tx.failed",
    });
    expect(stateOf(snapshot)).toEqual({
      error,
      phase: "prepare",
      status: "failed",
    });
    expect(snapshot).toMatchObject({ retry: "resend", status: "paused" });
  });

  it("moves signing to pending on tx.signed", function () {
    expect(stateOf(atApprovePending())).toEqual({
      hash: hashA,
      history: [],
      since: 100,
      status: "pending",
    });
  });

  it("moves signing to rejected on tx.rejected and pauses", function () {
    const error = new Error("user rejected");
    const snapshot = apply(atApproveSigning(), {
      error,
      key: "approve#0",
      type: "tx.rejected",
    });
    expect(stateOf(snapshot)).toEqual({ error, status: "rejected" });
    expect(snapshot).toMatchObject({ retry: "resend", status: "paused" });
  });

  it("moves signing to failed with phase sign on tx.failed", function () {
    const error = new Error("gas estimate reverted");
    const snapshot = apply(atApproveSigning(), {
      error,
      key: "approve#0",
      phase: "sign",
      type: "tx.failed",
    });
    expect(stateOf(snapshot)).toEqual({
      error,
      phase: "sign",
      status: "failed",
    });
  });

  it("ignores tx.failed when the phase does not match the state", function () {
    const signing = atApproveSigning();
    const preparing = atApprovePreparing();
    const error = new Error("x");
    expect(
      apply(signing, {
        error,
        key: "approve#0",
        phase: "prepare",
        type: "tx.failed",
      }),
    ).toBe(signing);
    expect(
      apply(preparing, {
        error,
        key: "approve#0",
        phase: "sign",
        type: "tx.failed",
      }),
    ).toBe(preparing);
  });

  it("stores the nonce on tx.seen", function () {
    const snapshot = apply(atApprovePending(), {
      key: "approve#0",
      nonce: 7,
      type: "tx.seen",
    });
    expect(stateOf(snapshot)).toEqual({
      hash: hashA,
      history: [],
      nonce: 7,
      since: 100,
      status: "pending",
    });
  });

  it("moves the old hash to history on tx.repriced", function () {
    const snapshot = apply(
      atApprovePending(),
      { hash: hashB, key: "approve#0", now: 150, type: "tx.repriced" },
      { hash: hashC, key: "approve#0", now: 180, type: "tx.repriced" },
    );
    expect(stateOf(snapshot)).toEqual({
      hash: hashC,
      history: [
        { hash: hashA, replacedAt: 150 },
        { hash: hashB, replacedAt: 180 },
      ],
      since: 100,
      status: "pending",
    });
  });

  it("moves pending to succeeded on tx.included and goes to the next step", function () {
    const receipt = createReceipt();
    const snapshot = apply(atApprovePending(), {
      key: "approve#0",
      receipt,
      type: "tx.included",
    });
    expect(snapshot.path[1]!.state).toEqual({
      hash: hashA,
      receipt,
      status: "succeeded",
    });
    expect(keyOf(snapshot)).toBe("deposit#0");
  });

  it("uses the hash of the receipt on tx.included", function () {
    const receipt = createReceipt({ hash: hashC });
    const snapshot = apply(atApprovePending(), {
      key: "approve#0",
      receipt,
      type: "tx.included",
    });
    expect(snapshot.path[1]!.state).toEqual({
      hash: hashC,
      receipt,
      status: "succeeded",
    });
  });

  it("moves pending to reverted on a reverted receipt and pauses", function () {
    const receipt = createReceipt({ status: "reverted" });
    const snapshot = apply(atApprovePending(), {
      key: "approve#0",
      receipt,
      type: "tx.included",
    });
    expect(stateOf(snapshot)).toEqual({
      hash: hashA,
      receipt,
      status: "reverted",
    });
    expect(snapshot).toMatchObject({ retry: "resend", status: "paused" });
  });

  it("moves pending to cancelled on tx.cancelled", function () {
    const receipt = createReceipt({ hash: hashB });
    const snapshot = apply(atApprovePending(), {
      key: "approve#0",
      receipt,
      type: "tx.cancelled",
    });
    expect(stateOf(snapshot)).toEqual({
      hash: hashA,
      receipt,
      status: "cancelled",
    });
    expect(snapshot).toMatchObject({ retry: "resend", status: "paused" });
  });

  it("moves pending to replaced on tx.replaced", function () {
    const receipt = createReceipt({ hash: hashB });
    const transaction = createTransaction(hashB);
    const snapshot = apply(atApprovePending(), {
      key: "approve#0",
      receipt,
      transaction,
      type: "tx.replaced",
    });
    expect(stateOf(snapshot)).toEqual({
      hash: hashA,
      receipt,
      status: "replaced",
      transaction,
    });
    expect(snapshot).toMatchObject({ retry: "resend", status: "paused" });
  });

  it("moves pending to lost on tx.lost and keeps the nonce", function () {
    const error = new Error("nonce used");
    const snapshot = apply(
      atApprovePending(),
      { key: "approve#0", nonce: 4, type: "tx.seen" },
      { error, key: "approve#0", type: "tx.lost" },
    );
    expect(stateOf(snapshot)).toEqual({
      error,
      hash: hashA,
      nonce: 4,
      status: "lost",
    });
    expect(snapshot).toMatchObject({ retry: "recheck", status: "paused" });
  });
});

describe("reduce: events that do not apply", function () {
  const receipt = createReceipt();
  const error = new Error("x");
  const events = (key: string): FlowEvent[] => [
    { key, type: "step.start" },
    { data: 1n, key, type: "tx.skipped" },
    { data: 1n, key, type: "tx.prepared" },
    { error, key, phase: "prepare", type: "tx.failed" },
    { error, key, phase: "sign", type: "tx.failed" },
    { error, key, type: "tx.rejected" },
    { hash: hashC, key, now: 1, type: "tx.signed" },
    { key, nonce: 1, type: "tx.seen" },
    { hash: hashC, key, now: 1, type: "tx.repriced" },
    { key, receipt, type: "tx.included" },
    { key, receipt, type: "tx.cancelled" },
    {
      key,
      receipt,
      transaction: createTransaction(hashC),
      type: "tx.replaced",
    },
    { error, key, type: "tx.lost" },
  ];
  const applicable: Record<string, FlowEvent["type"][]> = {
    idle: ["step.start"],
    pending: [
      "tx.seen",
      "tx.repriced",
      "tx.included",
      "tx.cancelled",
      "tx.replaced",
      "tx.lost",
    ],
    preparing: ["tx.skipped", "tx.prepared", "tx.failed"],
    signing: ["tx.failed", "tx.rejected", "tx.signed"],
  };
  const states: [string, () => FlowSnapshot][] = [
    ["idle", atApprove],
    ["preparing", atApprovePreparing],
    ["signing", atApproveSigning],
    ["pending", atApprovePending],
  ];

  it.each(states)(
    "returns the same object for events that do not apply to %s",
    function (status, create) {
      const snapshot = create();
      const key = keyOf(snapshot);
      const ignored = events(key).filter(
        (event) => !applicable[status]!.includes(event.type),
      );
      expect(ignored.length).toBeGreaterThan(0);
      for (const event of ignored) {
        expect(apply(snapshot, event)).toBe(snapshot);
      }
    },
  );

  it("returns the same object for an event with the key of an earlier visit", function () {
    const snapshot = atDepositPending();
    for (const event of events("approve#0")) {
      expect(apply(snapshot, event)).toBe(snapshot);
    }
  });

  it("returns the same object for step events when the flow is paused", function () {
    const snapshot = apply(atApproveSigning(), {
      error,
      key: "approve#0",
      type: "tx.rejected",
    });
    for (const event of events("approve#0")) {
      expect(apply(snapshot, event)).toBe(snapshot);
    }
  });

  it("returns the same object for retry when the flow is running", function () {
    const snapshot = atApprovePending();
    expect(apply(snapshot, { now: 1, type: "flow.retry" })).toBe(snapshot);
  });
});

describe("reduce: retry", function () {
  const pausedWith = function (event: FlowEvent) {
    const snapshot = apply(atApprovePending(), event);
    expect(snapshot.status).toBe("paused");
    return snapshot;
  };

  it.each<[string, FlowEvent]>([
    [
      "reverted",
      {
        key: "approve#0",
        receipt: createReceipt({ status: "reverted" }),
        type: "tx.included",
      },
    ],
    [
      "cancelled",
      { key: "approve#0", receipt: createReceipt(), type: "tx.cancelled" },
    ],
    [
      "replaced",
      {
        key: "approve#0",
        receipt: createReceipt(),
        transaction: createTransaction(hashB),
        type: "tx.replaced",
      },
    ],
  ])(
    "resends a %s step from idle with the same key",
    function (_status, event) {
      const snapshot = apply(pausedWith(event), {
        now: 500,
        type: "flow.retry",
      });
      expect(snapshot.status).toBe("running");
      expect(keyOf(snapshot)).toBe("approve#0");
      expect(stateOf(snapshot)).toEqual({ status: "idle" });
      expect(snapshot.path).toHaveLength(2);
      expect("retry" in snapshot).toBe(false);
    },
  );

  it("resends a rejected step from idle", function () {
    const snapshot = apply(
      atApproveSigning(),
      { error: new Error("no"), key: "approve#0", type: "tx.rejected" },
      { now: 500, type: "flow.retry" },
    );
    expect(stateOf(snapshot)).toEqual({ status: "idle" });
  });

  it.each([
    ["prepare", atApprovePreparing],
    ["sign", atApproveSigning],
  ] as const)(
    "resends a step that failed in the %s phase from idle",
    function (phase, create) {
      const paused = apply(create(), {
        error: new Error("no"),
        key: "approve#0",
        phase,
        type: "tx.failed",
      });
      expect(paused).toMatchObject({ retry: "resend", status: "paused" });
      const snapshot = apply(paused, { now: 500, type: "flow.retry" });
      expect(snapshot.status).toBe("running");
      expect(keyOf(snapshot)).toBe("approve#0");
      expect(stateOf(snapshot)).toEqual({ status: "idle" });
      expect(snapshot.path.at(-1)!.retries).toBe(1);
    },
  );

  it("rechecks a lost step as pending with the same hash and nonce", function () {
    const snapshot = apply(
      atApprovePending(),
      { key: "approve#0", nonce: 9, type: "tx.seen" },
      { error: new Error("lost"), key: "approve#0", type: "tx.lost" },
      { now: 500, type: "flow.retry" },
    );
    expect(stateOf(snapshot)).toEqual({
      hash: hashA,
      history: [],
      nonce: 9,
      since: 500,
      status: "pending",
    });
    expect(keyOf(snapshot)).toBe("approve#0");
  });
});

describe("reduce: retry count", function () {
  it("counts the resend retries of the current visit only", function () {
    const snapshot = apply(
      atApproveSigning(),
      { error: new Error("no"), key: "approve#0", type: "tx.rejected" },
      { now: 1, type: "flow.retry" },
    );
    expect(snapshot.path.map((visit) => visit.retries)).toEqual([undefined, 1]);
  });

  it("does not count a recheck retry", function () {
    const lost = apply(
      atApprovePending(),
      { error: new Error("lost"), key: "approve#0", type: "tx.lost" },
      { now: 1, type: "flow.retry" },
    );
    expect(lost.path[1]!.retries).toBeUndefined();
  });

  it("starts a new visit of a loop with no retries", function () {
    const snapshot = apply(
      atApproveSigning(),
      { error: new Error("no"), key: "approve#0", type: "tx.rejected" },
      { now: 1, type: "flow.retry" },
      { key: "approve#0", type: "step.start" },
      { data: { allowance: 10n }, key: "approve#0", type: "tx.skipped" },
    );
    expect(snapshot.path.at(-1)).toEqual({
      key: "deposit#0",
      kind: "tx",
      state: { status: "idle" },
      stepId: "deposit",
    });
  });
});

describe("reduce: abandon", function () {
  const cases: [string, () => FlowSnapshot, boolean][] = [
    ["idle", atApprove, true],
    ["preparing", atApprovePreparing, true],
    ["signing", atApproveSigning, false],
    ["pending", atApprovePending, false],
    [
      "paused",
      () =>
        apply(atApproveSigning(), {
          error: new Error("no"),
          key: "approve#0",
          type: "tx.rejected",
        }),
      true,
    ],
  ];

  it.each(cases)("canAbandon for %s is %s", function (_name, create, expected) {
    expect(canAbandon(create())).toBe(expected);
  });

  it.each(cases.filter(([, , allowed]) => allowed))(
    "abandons a flow in %s and keeps the current key",
    function (_name, create) {
      const snapshot = create();
      const next = apply(snapshot, { type: "flow.abandon" });
      expect(next.status).toBe("abandoned");
      expect(keyOf(next)).toBe(keyOf(snapshot));
    },
  );

  it.each(cases.filter(([, , allowed]) => !allowed))(
    "returns the same object for abandon in %s",
    function (_name, create) {
      const snapshot = create();
      expect(apply(snapshot, { type: "flow.abandon" })).toBe(snapshot);
    },
  );

  it("returns the same object for abandon when the flow succeeded", function () {
    const snapshot = atSucceeded();
    expect(canAbandon(snapshot)).toBe(false);
    expect(apply(snapshot, { type: "flow.abandon" })).toBe(snapshot);
  });

  it("returns the same object for abandon and retry when the flow is abandoned", function () {
    const snapshot = apply(atApprove(), { type: "flow.abandon" });
    expect(apply(snapshot, { type: "flow.abandon" })).toBe(snapshot);
    expect(apply(snapshot, { now: 1, type: "flow.retry" })).toBe(snapshot);
  });
});

describe("reduce: next", function () {
  it("follows a static next", function () {
    expect(
      keyOf(
        apply(atApprovePending(), {
          key: "approve#0",
          receipt: createReceipt(),
          type: "tx.included",
        }),
      ),
    ).toBe("deposit#0");
  });

  it("follows each branch of a function next", function () {
    expect(atApprove().path.map((visit) => visit.key)).toEqual([
      "mode#0",
      "approve#0",
    ]);
    const b = apply(
      start("b"),
      { key: "mode#0", type: "step.start" },
      { data: "b", key: "mode#0", type: "tx.skipped" },
    );
    expect(b.path.map((visit) => visit.key)).toEqual(["mode#0", "claim#0"]);
  });

  it("succeeds after a step with no next", function () {
    const snapshot = atSucceeded();
    expect(snapshot.status).toBe("succeeded");
    expect("current" in snapshot).toBe(false);
  });

  const claim = function (snapshot: FlowSnapshot, hash: `0x${string}`) {
    const key = keyOf(snapshot);
    return apply(
      snapshot,
      { key, type: "step.start" },
      { data: undefined, key, type: "tx.prepared" },
      { hash, key, now: 1, type: "tx.signed" },
      {
        key,
        receipt: createReceipt({ hash }),
        type: "tx.included",
      },
    );
  };
  const atClaim = (create = start) =>
    apply(
      create("b"),
      { key: "mode#0", type: "step.start" },
      { data: "b", key: "mode#0", type: "tx.skipped" },
    );

  it("loops with a function next and succeeds on done", function () {
    const snapshot = claim(claim(claim(atClaim(), hashA), hashB), hashC);
    expect(snapshot.status).toBe("succeeded");
    expect(snapshot.path.map((visit) => visit.key)).toEqual([
      "mode#0",
      "claim#0",
      "claim#1",
      "claim#2",
    ]);
    expect(
      snapshot.path
        .slice(1)
        .map((visit) => "hash" in visit.state && visit.state.hash),
    ).toEqual([hashA, hashB, hashC]);
  });

  it("pauses with MaxVisitsError when a step reaches maxVisits", function () {
    const limited = loosen(createDefinition(2));
    const reduceLimited = (snapshot: FlowSnapshot, ...events: FlowEvent[]) =>
      events.reduce(
        (state, event) =>
          reduce({ definition: limited, event, snapshot: state }),
        snapshot,
      );
    const claimLimited = function (
      snapshot: FlowSnapshot,
      hash: `0x${string}`,
    ) {
      const key = keyOf(snapshot);
      return reduceLimited(
        snapshot,
        { key, type: "step.start" },
        { data: undefined, key, type: "tx.prepared" },
        { hash, key, now: 1, type: "tx.signed" },
        {
          key,
          receipt: createReceipt({ hash }),
          type: "tx.included",
        },
      );
    };
    const first = reduceLimited(
      start("b"),
      { key: "mode#0", type: "step.start" },
      { data: "b", key: "mode#0", type: "tx.skipped" },
    );
    const snapshot = claimLimited(claimLimited(first, hashA), hashB);
    expect(snapshot.path.map((visit) => visit.key)).toEqual([
      "mode#0",
      "claim#0",
      "claim#1",
      "claim#2",
    ]);
    const state = stateOf(snapshot) as Extract<StepState, { status: "failed" }>;
    expect(state).toMatchObject({ phase: "prepare", status: "failed" });
    expect(state.error).toBeInstanceOf(MaxVisitsError);
    expect(state.error.message).toBe(
      'Step "claim" reached the limit of 2 visits',
    );
    expect(snapshot).toMatchObject({ retry: "none", status: "paused" });
    expect(canRetry(snapshot)).toBe(false);
    expect(reduceLimited(snapshot, { now: 1, type: "flow.retry" })).toBe(
      snapshot,
    );
    expect(
      reduceLimited(snapshot, { key: "claim#2", type: "step.start" }),
    ).toBe(snapshot);
    expect(reduceLimited(snapshot, { type: "flow.abandon" }).status).toBe(
      "abandoned",
    );
  });

  it("refuses retry at maxVisits when the class name is minified and after a codec round trip", function () {
    const original = Object.getOwnPropertyDescriptor(MaxVisitsError, "name")!;
    Object.defineProperty(MaxVisitsError, "name", { value: "e" });
    try {
      const limited = loosen(createDefinition(1));
      const key = "claim#0";
      const snapshot = [
        { key: "mode#0", type: "step.start" },
        { data: "b", key: "mode#0", type: "tx.skipped" },
        { key, type: "step.start" },
        { data: undefined, key, type: "tx.prepared" },
        { hash: hashA, key, now: 1, type: "tx.signed" },
        { key, receipt: createReceipt(), type: "tx.included" },
      ].reduce<FlowSnapshot>(
        (state, event) =>
          reduce({
            definition: limited,
            event: event as FlowEvent,
            snapshot: state,
          }),
        start("b"),
      );
      expect(keyOf(snapshot)).toBe("claim#1");
      expect(snapshot).toMatchObject({ retry: "none", status: "paused" });
      expect(canRetry(snapshot)).toBe(false);
      const restored = deserialize(serialize(snapshot));
      expect(canRetry(restored)).toBe(false);
      expect(
        reduce({
          definition: limited,
          event: { now: 2, type: "flow.retry" },
          snapshot: restored,
        }),
      ).toBe(restored);
    } finally {
      Object.defineProperty(MaxVisitsError, "name", original);
    }
  });

  it("pauses with no retry when a function next returns an unknown id, and keeps the step done", function () {
    const broken = loosen(
      defineFlow({
        initial: "a",
        steps: {
          a: {
            kind: "tx",
            // @ts-expect-error the id does not exist
            next: () => "zzz",
            send,
            skip: () => true,
          },
        },
        type: "broken",
        validate,
      }),
    );
    const snapshot = reduce({
      definition: broken,
      event: { key: "a#0", type: "step.start" },
      snapshot: createSnapshot({ initial: "a", input: {} }),
    });
    const paused = reduce({
      definition: broken,
      event: { data: undefined, key: "a#0", type: "tx.skipped" },
      snapshot,
    });
    expect(paused).toMatchObject({
      error: {
        code: "definition-failed",
        message: 'The next step of "a" failed: Flow "broken" has no step "zzz"',
      },
      path: [{ key: "a#0", state: { status: "skipped" } }],
      retry: "none",
      status: "paused",
    });
    expect(canRetry(paused)).toBe(false);
    expect(canAbandon(paused)).toBe(true);
  });
});

describe("reduce: sign and gate steps", function () {
  type KindsInput = { after: "claim" | "deliver" | "done" | "throw" };
  const signature: Hex = `0x${"1".repeat(130)}`;
  const kinds = loosen(
    defineFlow({
      initial: "terms",
      maxVisits: 1,
      steps: {
        claim: { kind: "tx", send },
        deliver: {
          before: async ({ input }: StepContext<KindsInput>) => input.after,
          kind: "gate",
          next(_ctx, { data }) {
            if (data === "throw") {
              throw new Error("broken next");
            }
            return data;
          },
        },
        terms: { kind: "sign", next: "deliver", sign: async () => signature },
      },
      type: "kinds",
      validate: (input: KindsInput) => (input.after ? undefined : "No"),
    }),
  );
  const applyKinds = (snapshot: FlowSnapshot, ...events: FlowEvent[]) =>
    events.reduce(
      (state, event) => reduce({ definition: kinds, event, snapshot: state }),
      snapshot,
    );

  const atTermsPreparing = (after: KindsInput["after"] = "claim") =>
    applyKinds(
      createSnapshot({
        initial: "terms",
        input: { after },
        kind: "sign",
        type: "kinds",
      }),
      { key: "terms#0", type: "step.start" },
    );
  const atTermsSigning = () =>
    applyKinds(atTermsPreparing(), {
      data: 1n,
      key: "terms#0",
      type: "tx.prepared",
    });
  const atGateWaiting = (after: KindsInput["after"] = "claim") =>
    applyKinds(
      atTermsPreparing(after),
      { data: undefined, key: "terms#0", type: "tx.prepared" },
      { key: "terms#0", signature, type: "sign.signed" },
      { key: "deliver#0", type: "step.start" },
      { data: after, key: "deliver#0", now: 700, type: "gate.reached" },
    );

  it("moves a sign step from preparing to signing, then to signed, and goes to the next step", function () {
    const signing = atTermsSigning();
    expect(stateOf(signing)).toEqual({ status: "signing" });
    expect(signing.results).toEqual({ terms: 1n });
    const snapshot = applyKinds(signing, {
      key: "terms#0",
      signature,
      type: "sign.signed",
    });
    expect(snapshot.path[0]).toMatchObject({
      kind: "sign",
      state: { signature, status: "signed" },
    });
    expect(keyOf(snapshot)).toBe("deliver#0");
    expect(snapshot.path.at(-1)!.kind).toBe("gate");
  });

  it.each<[string, FlowEvent, StepState]>([
    [
      "rejected",
      { error: new Error("no"), key: "terms#0", type: "tx.rejected" },
      { error: new Error("no"), status: "rejected" },
    ],
    [
      "failed",
      {
        error: new Error("wallet"),
        key: "terms#0",
        phase: "sign",
        type: "tx.failed",
      },
      { error: new Error("wallet"), phase: "sign", status: "failed" },
    ],
  ])(
    "pauses a sign step that is %s, with retry resend",
    function (_status, event, state) {
      const snapshot = applyKinds(atTermsSigning(), event);
      expect(snapshot).toMatchObject({ retry: "resend", status: "paused" });
      expect(stateOf(snapshot)).toEqual(state);
    },
  );

  it("skips a sign step and a gate on tx.skipped", function () {
    const snapshot = applyKinds(
      atTermsPreparing("done"),
      { data: undefined, key: "terms#0", type: "tx.skipped" },
      { key: "deliver#0", type: "step.start" },
      { data: "done", key: "deliver#0", type: "tx.skipped" },
    );
    expect(snapshot.status).toBe("succeeded");
    expect(snapshot.path.map((visit) => visit.state)).toEqual([
      { status: "skipped" },
      { status: "skipped" },
    ]);
  });

  it("moves a gate from preparing to waiting on gate.reached, and the flow waits", function () {
    const snapshot = atGateWaiting();
    expect(snapshot.status).toBe("waiting");
    expect(keyOf(snapshot)).toBe("deliver#0");
    expect(stateOf(snapshot)).toEqual({ since: 700, status: "waiting" });
    expect(snapshot.results).toMatchObject({ deliver: "claim" });
  });

  it("completes the gate on continue and goes to the next step", function () {
    const snapshot = applyKinds(atGateWaiting("claim"), {
      type: "flow.continue",
    });
    expect(snapshot.status).toBe("running");
    expect(snapshot.path[1]!.state).toEqual({ status: "completed" });
    expect(keyOf(snapshot)).toBe("claim#0");
  });

  it("succeeds on continue when the gate is the last step", function () {
    const snapshot = applyKinds(atGateWaiting("done"), {
      type: "flow.continue",
    });
    expect(snapshot.status).toBe("succeeded");
    expect(snapshot.path.at(-1)!.state).toEqual({ status: "completed" });
  });

  it("pauses with no retry on continue when the next of the gate throws", function () {
    const snapshot = applyKinds(atGateWaiting("throw"), {
      type: "flow.continue",
    });
    expect(snapshot).toMatchObject({
      error: { code: "definition-failed" },
      retry: "none",
      status: "paused",
    });
    expect(stateOf(snapshot)).toEqual({ status: "completed" });
  });

  it("pauses with no retry on continue when the next step reached maxVisits", function () {
    const snapshot = applyKinds(atGateWaiting("deliver"), {
      type: "flow.continue",
    });
    expect(snapshot).toMatchObject({ retry: "none", status: "paused" });
    expect(keyOf(snapshot)).toBe("deliver#1");
    const state = stateOf(snapshot) as Extract<StepState, { status: "failed" }>;
    expect(state).toMatchObject({ phase: "prepare", status: "failed" });
    expect(state.error).toBeInstanceOf(MaxVisitsError);
  });

  it("abandons a waiting flow, and ignores continue when the flow does not wait", function () {
    const waiting = atGateWaiting();
    expect(applyKinds(waiting, { type: "flow.abandon" })).toMatchObject({
      current: "deliver#0",
      status: "abandoned",
    });
    const signing = atTermsSigning();
    expect(applyKinds(signing, { type: "flow.continue" })).toBe(signing);
  });
});

describe("reduce: resume", function () {
  it("moves a preparing step to idle", function () {
    const snapshot = apply(atApprovePreparing(), { type: "flow.resumed" });
    expect(snapshot.status).toBe("running");
    expect(stateOf(snapshot)).toEqual({ status: "idle" });
  });

  it("fails a signing step with interrupted, and pauses with retry resend", function () {
    const snapshot = apply(atApproveSigning(), { type: "flow.resumed" });
    expect(snapshot).toMatchObject({ retry: "resend", status: "paused" });
    expect(stateOf(snapshot)).toMatchObject({
      error: { code: "interrupted" },
      phase: "sign",
      status: "failed",
    });
  });

  it.each<[string, () => FlowSnapshot]>([
    ["idle", atApprove],
    ["pending", atApprovePending],
    [
      "a paused flow",
      () =>
        apply(atApproveSigning(), {
          error: new Error("no"),
          key: "approve#0",
          type: "tx.rejected",
        }),
    ],
  ])("returns the same object for %s", function (_name, create) {
    const snapshot = create();
    expect(apply(snapshot, { type: "flow.resumed" })).toBe(snapshot);
  });
});
