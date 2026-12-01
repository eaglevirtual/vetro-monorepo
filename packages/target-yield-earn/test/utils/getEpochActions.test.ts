import { describe, expect, it } from "vitest";

import { getEpochActions } from "../../src/utils/getEpochActions.ts";
import { getEpochPhase } from "../../src/utils/getEpochPhase.ts";

const epoch = {
  accrualInterval: { end: 400n, start: 150n },
  end: 400n,
  entryWindow: { end: 220n, start: 100n },
  exitWindow: { end: 400n, start: 250n },
  start: 100n,
};

describe.each([
  { entry: false, epoch: null, exit: false, name: "no epoch", now: 0n },
  { entry: false, epoch, exit: false, name: "limbo before start", now: 99n },
  { entry: true, epoch, exit: false, name: "entry window", now: 100n },
  { entry: false, epoch, exit: false, name: "between windows", now: 220n },
  { entry: false, epoch, exit: true, name: "exit window", now: 250n },
  { entry: false, epoch, exit: false, name: "limbo at end", now: 400n },
  {
    entry: true,
    epoch: { ...epoch, entryWindow: { end: 300n, start: 100n } },
    exit: true,
    name: "overlapping windows",
    now: 250n,
  },
])(
  "getEpochActions during $name",
  function ({ entry, epoch: currentEpoch, exit, now }) {
    const epochPhase = getEpochPhase({ epoch: currentEpoch, now });

    it("only allows requests and cancellation in their windows", function () {
      expect(
        getEpochActions({
          epochPhase,
          isPaused: false,
          isShutdown: false,
          isTerminated: false,
        }),
      ).toEqual({
        canCancelRedeem: exit,
        canRequestDeposit: entry,
        canRequestRedeem: exit,
      });
    });

    it("pause blocks deposits only", function () {
      expect(
        getEpochActions({
          epochPhase,
          isPaused: true,
          isShutdown: false,
          isTerminated: false,
        }),
      ).toEqual({
        canCancelRedeem: exit,
        canRequestDeposit: false,
        canRequestRedeem: exit,
      });
    });

    it.each([false, true])(
      "shutdown blocks requests but not cancellation (paused: %s)",
      function (isPaused) {
        expect(
          getEpochActions({
            epochPhase,
            isPaused,
            isShutdown: true,
            isTerminated: false,
          }),
        ).toEqual({
          canCancelRedeem: exit,
          canRequestDeposit: false,
          canRequestRedeem: false,
        });
      },
    );

    it.each([false, true])(
      "termination allows redeem requests in every phase (paused: %s)",
      function (isPaused) {
        expect(
          getEpochActions({
            epochPhase,
            isPaused,
            isShutdown: false,
            isTerminated: true,
          }),
        ).toEqual({
          canCancelRedeem: exit,
          canRequestDeposit: false,
          canRequestRedeem: true,
        });
      },
    );

    it.each([false, true])(
      "shutdown overrides termination (paused: %s)",
      function (isPaused) {
        expect(
          getEpochActions({
            epochPhase,
            isPaused,
            isShutdown: true,
            isTerminated: true,
          }),
        ).toEqual({
          canCancelRedeem: exit,
          canRequestDeposit: false,
          canRequestRedeem: false,
        });
      },
    );
  },
);
