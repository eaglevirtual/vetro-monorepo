import { describe, expect, it } from "vitest";

import { combineDepositState } from "../../../../../src/pages/earn/hooks/targetYieldPool/useDepositState";

const settled = <T>(data: T) => ({
  data,
  isError: false,
  isLoading: false,
  isPending: false,
});

const pending = {
  data: undefined,
  isError: false,
  isLoading: false,
  isPending: true,
};
const loading = { ...pending, isLoading: true };
const failed = { ...pending, isError: true, isPending: false };
const epoch = {
  accrualInterval: { end: 400n, start: 150n },
  deposits: 100n,
  end: 400n,
  entryWindow: { end: 220n, start: 100n },
  exitWindow: { end: 400n, start: 250n },
  maxDeposits: 1_000n,
  rate: 1n,
  start: 100n,
};
const readyReads: Parameters<typeof combineDepositState>[0] = [
  settled(1n),
  settled(epoch),
  settled(true),
  settled(false),
  settled(true),
];
const reads = [
  { index: 0, name: "epoch id" },
  { index: 1, name: "epoch" },
  { index: 2, name: "pause" },
  { index: 3, name: "shutdown" },
  { index: 4, name: "termination" },
];

describe("combineDepositState", function () {
  it("preserves the epoch and all vault switches once reads settle", function () {
    expect(combineDepositState(readyReads)).toEqual({
      data: {
        epoch,
        isPaused: true,
        isShutdown: false,
        isTerminated: true,
      },
      isError: false,
      isLoading: false,
      isPending: false,
    });
  });

  it("maps epoch id zero to a null epoch without waiting for the disabled epoch query", function () {
    expect(
      combineDepositState([
        settled(0n),
        pending,
        settled(true),
        settled(false),
        settled(true),
      ]),
    ).toEqual({
      data: {
        epoch: null,
        isPaused: true,
        isShutdown: false,
        isTerminated: true,
      },
      isError: false,
      isLoading: false,
      isPending: false,
    });
  });

  it.each(reads)("surfaces loading in the $name read", function ({ index }) {
    const results: Parameters<typeof combineDepositState>[0] = [...readyReads];
    results[index] = loading;

    expect(combineDepositState(results)).toEqual({
      data: undefined,
      isError: false,
      isLoading: true,
      isPending: true,
    });
  });

  it.each(reads)("surfaces an error in the $name read", function ({ index }) {
    const results: Parameters<typeof combineDepositState>[0] = [...readyReads];
    results[index] = failed;

    expect(combineDepositState(results)).toEqual({
      data: undefined,
      isError: true,
      isLoading: false,
      isPending: false,
    });
  });

  describe.each(reads.filter((read) => read.index >= 2))(
    "without an epoch, the $name read",
    function ({ index }) {
      it("still surfaces loading", function () {
        const results: Parameters<typeof combineDepositState>[0] = [
          ...readyReads,
        ];
        results[0] = settled(0n);
        results[1] = pending;
        results[index] = loading;

        expect(combineDepositState(results)).toEqual({
          data: undefined,
          isError: false,
          isLoading: true,
          isPending: true,
        });
      });

      it("still surfaces an error", function () {
        const results: Parameters<typeof combineDepositState>[0] = [
          ...readyReads,
        ];
        results[0] = settled(0n);
        results[1] = pending;
        results[index] = failed;

        expect(combineDepositState(results)).toEqual({
          data: undefined,
          isError: true,
          isLoading: false,
          isPending: false,
        });
      });
    },
  );
});
