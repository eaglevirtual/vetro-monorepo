import { zeroAddress } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";

import { useDepositState } from "../../../../../src/pages/earn/hooks/targetYieldPool/useDepositState";
import { useEpochActions } from "../../../../../src/pages/earn/hooks/targetYieldPool/useEpochActions";

vi.mock(
  "../../../../../src/pages/earn/hooks/targetYieldPool/useDepositState",
  () => ({
    useDepositState: vi.fn(),
  }),
);

const now = 1735689600;
const epoch = {
  accrualInterval: { end: BigInt(now + 50), start: BigInt(now + 30) },
  deposits: 0n,
  end: BigInt(now + 50),
  entryWindow: { end: BigInt(now + 20), start: BigInt(now + 10) },
  exitWindow: { end: BigInt(now + 50), start: BigInt(now + 40) },
  maxDeposits: 1_000n,
  rate: 1n,
  start: BigInt(now + 10),
};
const readyState = {
  data: { epoch, isPaused: false, isShutdown: false, isTerminated: false },
  isError: false,
  isLoading: false,
  isPending: false,
};

function EpochActionsProbe() {
  const result = useEpochActions(zeroAddress);
  return <output>{JSON.stringify(result)}</output>;
}

describe("useEpochActions", function () {
  beforeEach(function () {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(now * 1000);
    vi.mocked(useDepositState).mockReturnValue(readyState);
  });

  afterEach(function () {
    vi.useRealTimers();
  });

  it("keeps data undefined until reads are ready instead of reporting no epoch", async function () {
    vi.mocked(useDepositState).mockReturnValue({
      data: undefined,
      isError: false,
      isLoading: true,
      isPending: true,
    });
    const screen = await render(<EpochActionsProbe />);
    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent(
        JSON.stringify({ isError: false, isLoading: true, isPending: true }),
      );

    vi.mocked(useDepositState).mockReturnValue(readyState);
    await screen.rerender(<EpochActionsProbe />);
    expect(screen.container.textContent).toContain('"phase":"limbo"');
  });

  it.each([
    { entry: true, exit: false, seconds: 10 },
    { entry: false, exit: true, seconds: 40 },
  ])(
    "keeps cached phase data but closes all gates when a read fails at $seconds seconds",
    async function ({ entry, exit, seconds }) {
      vi.setSystemTime((now + seconds) * 1000);
      vi.mocked(useDepositState).mockReturnValue({
        ...readyState,
        isError: true,
      });
      const screen = await render(<EpochActionsProbe />);
      await expect.element(screen.getByRole("status")).toHaveTextContent(
        JSON.stringify({
          data: {
            actions: {
              canCancelRedeem: false,
              canRequestDeposit: false,
              canRequestRedeem: false,
            },
            epochPhase: {
              isAccruing: exit,
              isInEntryWindow: entry,
              isInExitWindow: exit,
              phase: "active",
            },
          },
          isError: true,
          isLoading: false,
          isPending: false,
        }),
      );
    },
  );

  it("allows redemption before the first epoch only when terminated and not shut down", async function () {
    const state = {
      ...readyState,
      data: { ...readyState.data, epoch: null, isTerminated: true },
    };
    vi.mocked(useDepositState).mockReturnValue(state);
    const screen = await render(<EpochActionsProbe />);
    expect(screen.container.textContent).toContain(
      '"actions":{"canCancelRedeem":false,"canRequestDeposit":false,"canRequestRedeem":true}',
    );
    expect(screen.container.textContent).toContain('"phase":"no-epoch"');

    vi.mocked(useDepositState).mockReturnValue({
      ...state,
      data: { ...state.data, isShutdown: true },
    });
    await screen.rerender(<EpochActionsProbe />);
    expect(screen.container.textContent).toContain('"canRequestRedeem":false');
  });

  it("updates every window boundary without a refetch", async function () {
    const screen = await render(<EpochActionsProbe />);

    for (const step of [
      {
        accruing: false,
        entry: false,
        exit: false,
        phase: "limbo",
        seconds: 0,
      },
      {
        accruing: false,
        entry: true,
        exit: false,
        phase: "active",
        seconds: 10,
      },
      {
        accruing: false,
        entry: false,
        exit: false,
        phase: "active",
        seconds: 10,
      },
      {
        accruing: true,
        entry: false,
        exit: false,
        phase: "active",
        seconds: 10,
      },
      {
        accruing: true,
        entry: false,
        exit: true,
        phase: "active",
        seconds: 10,
      },
      {
        accruing: false,
        entry: false,
        exit: false,
        phase: "limbo",
        seconds: 10,
      },
    ]) {
      await vi.advanceTimersByTimeAsync(step.seconds * 1000);
      await expect.element(screen.getByRole("status")).toHaveTextContent(
        JSON.stringify({
          data: {
            actions: {
              canCancelRedeem: step.exit,
              canRequestDeposit: step.entry,
              canRequestRedeem: step.exit,
            },
            epochPhase: {
              isAccruing: step.accruing,
              isInEntryWindow: step.entry,
              isInExitWindow: step.exit,
              phase: step.phase,
            },
          },
          isError: false,
          isLoading: false,
          isPending: false,
        }),
      );
    }
  });

  it("keeps cancellation open during shutdown and closes it at maturity", async function () {
    vi.setSystemTime((now + 40) * 1000);
    vi.mocked(useDepositState).mockReturnValue({
      ...readyState,
      data: { ...readyState.data, isShutdown: true },
    });
    const screen = await render(<EpochActionsProbe />);
    expect(screen.container.textContent).toContain(
      '"actions":{"canCancelRedeem":true,"canRequestDeposit":false,"canRequestRedeem":false}',
    );

    await vi.advanceTimersByTimeAsync(10_000);
    await expect.element(screen.getByRole("status")).toHaveTextContent(
      JSON.stringify({
        data: {
          actions: {
            canCancelRedeem: false,
            canRequestDeposit: false,
            canRequestRedeem: false,
          },
          epochPhase: {
            isAccruing: false,
            isInEntryWindow: false,
            isInExitWindow: false,
            phase: "limbo",
          },
        },
        isError: false,
        isLoading: false,
        isPending: false,
      }),
    );
  });
});
