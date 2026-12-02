import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createPublicClient, http, zeroAddress } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";

import {
  emptyRedeemRequest,
  fetchRedeemRequest,
} from "../../../../../src/fetchers/earn/targetYieldPool/fetchRedeemRequest";
import { useDepositState } from "../../../../../src/pages/earn/hooks/targetYieldPool/useDepositState";
import { useRedeemRequest } from "../../../../../src/pages/earn/hooks/targetYieldPool/useRedeemRequest";

vi.mock("../../../../../src/hooks/useEthereumClient", () => ({
  useEthereumClient: () =>
    createPublicClient({ transport: http("https://unused.invalid") }),
}));

vi.mock("wagmi", () => ({
  useAccount: () => ({ address: zeroAddress }),
}));

vi.mock(
  "../../../../../src/pages/earn/hooks/targetYieldPool/useDepositState",
  () => ({
    useDepositState: vi.fn(),
  }),
);

vi.mock(
  "../../../../../src/fetchers/earn/targetYieldPool/fetchRedeemRequest",
  async function (importOriginal) {
    const original =
      await importOriginal<
        typeof import("../../../../../src/fetchers/earn/targetYieldPool/fetchRedeemRequest")
      >();
    return { ...original, fetchRedeemRequest: vi.fn() };
  },
);

const now = 1735689600;
const state = {
  data: {
    epoch: {
      accrualInterval: { end: BigInt(now + 10), start: BigInt(now - 10) },
      deposits: 0n,
      end: BigInt(now + 10),
      entryWindow: { end: BigInt(now - 5), start: BigInt(now - 10) },
      exitWindow: { end: BigInt(now + 10), start: BigInt(now - 5) },
      maxDeposits: 1_000n,
      rate: 1n,
      start: BigInt(now - 10),
    },
    isPaused: false,
    isShutdown: false,
    isTerminated: false,
  },
  isError: false,
  isLoading: false,
  isPending: false,
};

function RequestProbe() {
  const { data } = useRedeemRequest(zeroAddress);
  return (
    <output>
      {data
        ? `${data.state}:${data.canCancel}:${data.canClaim}:${data.shares}`
        : "loading"}
    </output>
  );
}

describe("useRedeemRequest", function () {
  let queryClient: QueryClient;

  beforeEach(function () {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(now * 1000);
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    vi.mocked(useDepositState).mockReturnValue(state);
  });

  afterEach(function () {
    queryClient.clear();
    vi.useRealTimers();
  });

  it("closes cached cancellation eligibility at maturity during shutdown without refetching", async function () {
    vi.mocked(useDepositState).mockReturnValue({
      ...state,
      data: { ...state.data, isShutdown: true },
    });
    vi.mocked(fetchRedeemRequest).mockResolvedValue({
      ...emptyRedeemRequest,
      cancelableShares: 495n,
      pendingAssets: 500n,
      pendingShares: 495n,
    });
    const screen = await render(
      <QueryClientProvider client={queryClient}>
        <RequestProbe />
      </QueryClientProvider>,
    );
    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent("pending:true:false:495");

    await vi.advanceTimersByTimeAsync(10_000);

    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent("pending:false:false:495");
    expect(fetchRedeemRequest).toHaveBeenCalledTimes(1);
  });

  it("keeps a claimable exit readable after a cached epoch read fails", async function () {
    vi.mocked(fetchRedeemRequest).mockResolvedValue({
      ...emptyRedeemRequest,
      claimableAssets: 500n,
      claimableShares: 495n,
      maxRedeemShares: 495n,
    });
    const screen = await render(
      <QueryClientProvider client={queryClient}>
        <RequestProbe />
      </QueryClientProvider>,
    );
    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent("claimable:false:true:495");

    vi.mocked(useDepositState).mockReturnValue({ ...state, isError: true });
    await screen.rerender(
      <QueryClientProvider client={queryClient}>
        <RequestProbe />
      </QueryClientProvider>,
    );

    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent("claimable:false:true:495");
    expect(fetchRedeemRequest).toHaveBeenCalledTimes(2);
  });
});
