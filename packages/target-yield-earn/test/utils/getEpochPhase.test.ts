import { describe, expect, it } from "vitest";

import { getEpochPhase } from "../../src/utils/getEpochPhase.ts";

const epoch = {
  accrualInterval: { end: 300n, start: 150n },
  end: 400n,
  entryWindow: { end: 220n, start: 100n },
  exitWindow: { end: 400n, start: 250n },
  start: 100n,
};

describe("getEpochPhase", function () {
  it("returns no-epoch with closed windows for a null epoch", function () {
    expect(getEpochPhase({ epoch: null, now: 100n })).toEqual({
      isAccruing: false,
      isInEntryWindow: false,
      isInExitWindow: false,
      phase: "no-epoch",
    });
  });

  it.each([99n, 400n, 401n])(
    "returns limbo with closed windows at %s",
    function (now) {
      expect(getEpochPhase({ epoch, now })).toEqual({
        isAccruing: false,
        isInEntryWindow: false,
        isInExitWindow: false,
        phase: "limbo",
      });
    },
  );

  it.each([
    {
      expected: true,
      name: "entry start",
      now: 100n,
      window: "isInEntryWindow" as const,
    },
    {
      expected: false,
      name: "entry end",
      now: 220n,
      window: "isInEntryWindow" as const,
    },
    {
      expected: false,
      name: "before accrual",
      now: 149n,
      window: "isAccruing" as const,
    },
    {
      expected: true,
      name: "accrual start",
      now: 150n,
      window: "isAccruing" as const,
    },
    {
      expected: false,
      name: "accrual end",
      now: 300n,
      window: "isAccruing" as const,
    },
    {
      expected: false,
      name: "before exit",
      now: 249n,
      window: "isInExitWindow" as const,
    },
    {
      expected: true,
      name: "exit start",
      now: 250n,
      window: "isInExitWindow" as const,
    },
    {
      expected: false,
      name: "exit end",
      now: 400n,
      window: "isInExitWindow" as const,
    },
  ])(
    "handles $name with a half-open window",
    function ({ expected, now, window }) {
      const result = getEpochPhase({ epoch, now });
      expect(result[window]).toBe(expected);
    },
  );

  it("handles overlapping entry, accrual and exit windows", function () {
    expect(
      getEpochPhase({
        epoch: {
          ...epoch,
          accrualInterval: { end: 300n, start: 200n },
          entryWindow: { end: 260n, start: 100n },
          exitWindow: { end: 400n, start: 250n },
        },
        now: 250n,
      }),
    ).toEqual({
      isAccruing: true,
      isInEntryWindow: true,
      isInExitWindow: true,
      phase: "active",
    });
  });
});
