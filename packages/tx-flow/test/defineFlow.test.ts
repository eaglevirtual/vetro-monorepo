import { describe, expect, it } from "vitest";

import { defineFlow } from "../src/defineFlow.ts";

import { hashA } from "./fixtures.ts";

const send = async () => hashA;
const validate = (input: object) => (input ? undefined : "No input");

describe("defineFlow", function () {
  it("throws when there are no steps", function () {
    expect(() =>
      // @ts-expect-error a flow needs a step for its initial id
      defineFlow({ initial: "a", steps: {}, type: "t", validate }),
    ).toThrow('Flow "t" has no steps');
  });

  it("throws when initial is not a step", function () {
    expect(() =>
      defineFlow({
        // @ts-expect-error the initial id does not exist
        initial: "b",
        steps: { a: { kind: "tx", send } },
        type: "t",
        validate,
      }),
    ).toThrow('Flow "t" has an initial step "b" that does not exist');
  });

  it("throws when a static next is not a step", function () {
    expect(() =>
      defineFlow({
        initial: "a",
        // @ts-expect-error the next id does not exist
        steps: { a: { kind: "tx", next: "b", send } },
        type: "t",
        validate,
      }),
    ).toThrow('Step "a" of flow "t" goes to "b", which does not exist');
  });

  it.each(["a#1", "done"])("throws for the step id %s", function (id) {
    expect(() =>
      defineFlow({
        initial: id,
        steps: { [id]: { kind: "tx", send } },
        type: "t",
        validate,
      }),
    ).toThrow(`Flow "t" has an invalid step id "${id}"`);
  });

  it.each([0, -1, 1.5])("throws for maxVisits %s", function (maxVisits) {
    expect(() =>
      defineFlow({
        initial: "a",
        maxVisits,
        steps: { a: { kind: "tx", send } },
        type: "t",
        validate,
      }),
    ).toThrow('Flow "t" needs a maxVisits of 1 or more');
  });

  it("throws when a step cannot be reached from initial", function () {
    expect(() =>
      defineFlow({
        initial: "a",
        steps: {
          a: { kind: "tx", next: "b", send },
          b: { kind: "tx", send },
          c: { kind: "tx", next: "b", send },
        },
        type: "t",
        validate,
      }),
    ).toThrow('Step "c" of flow "t" cannot be reached');
  });

  it("does not check reachability when a step has a function next", function () {
    const flow = defineFlow({
      initial: "a",
      steps: {
        a: { kind: "tx", next: () => "done", send },
        b: { kind: "tx", send },
      },
      type: "t",
      validate,
    });
    expect(Object.keys(flow.steps)).toEqual(["a", "b"]);
  });

  it("accepts a static loop between two steps", function () {
    const flow = defineFlow({
      initial: "claim",
      steps: {
        check: { kind: "gate", next: "claim" },
        claim: { kind: "tx", next: "check", send },
      },
      type: "t",
      validate,
    });
    expect(flow.initial).toBe("claim");
  });

  it("throws when a gate goes to a step that does not exist", function () {
    expect(() =>
      defineFlow({
        initial: "request",
        steps: {
          // @ts-expect-error the next id does not exist
          cooldown: { kind: "gate", next: "redeem" },
          request: { kind: "tx", next: "cooldown", send },
        },
        type: "t",
        validate,
      }),
    ).toThrow(
      'Step "cooldown" of flow "t" goes to "redeem", which does not exist',
    );
  });

  it("throws for a step that no step after a gate reaches", function () {
    expect(() =>
      defineFlow({
        initial: "request",
        steps: {
          cancel: { kind: "tx", send },
          cooldown: { kind: "gate", next: "redeem" },
          redeem: { kind: "tx", send },
          request: { kind: "tx", next: "cooldown", send },
        },
        type: "t",
        validate,
      }),
    ).toThrow('Step "cancel" of flow "t" cannot be reached');
  });

  it("checks reachability from initial, also for a flow that starts later with from", function () {
    expect(() =>
      defineFlow({
        initial: "prove",
        steps: {
          claim: { kind: "tx", send },
          initiate: { kind: "tx", next: "prove", send },
          prove: { kind: "tx", next: "claim", send },
        },
        type: "t",
        validate,
      }),
    ).toThrow('Step "initiate" of flow "t" cannot be reached');
  });
});
