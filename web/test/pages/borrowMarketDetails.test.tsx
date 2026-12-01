import { marketIds } from "@vetro-protocol/morpho-blue-market";
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigationType,
} from "react-router";
import { expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";

import { CanonicalRoute } from "../../src/components/canonicalRoute";
import { BorrowMarketDetails } from "../../src/pages/borrowMarketDetails";

vi.mock("../../src/hooks/borrow/useMarketData", () => ({
  marketDataOptions: vi.fn(),
  marketDataQueryKey: vi.fn(),
  useMarketData: () => ({
    data: undefined,
    fetchStatus: "fetching",
    isError: false,
  }),
}));

const CurrentLocation = function () {
  const { hash, pathname, search } = useLocation();
  const navigationType = useNavigationType();

  return (
    <>
      <output aria-label="Current location">{`${pathname}${search}${hash}`}</output>
      <output aria-label="Navigation type">{navigationType}</output>
    </>
  );
};

const renderBorrowMarketDetails = async (initialEntry: string) =>
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route
          element={
            <>
              <CanonicalRoute
                basePath="borrow"
                param="marketId"
                values={marketIds}
              >
                {(marketId) => <BorrowMarketDetails marketId={marketId} />}
              </CanonicalRoute>
              <CurrentLocation />
            </>
          }
          path="/:lang/borrow/:marketId"
        />
        <Route
          element={
            <>
              <h1>Not found</h1>
              <CurrentLocation />
            </>
          }
          path="/:lang/not-found"
        />
      </Routes>
    </MemoryRouter>,
  );

it("canonicalizes uppercase market IDs and preserves the query and hash", async function () {
  const [marketId] = marketIds;
  const uppercaseMarketId = marketId.toUpperCase();
  const screen = await renderBorrowMarketDetails(
    `/en/borrow/${uppercaseMarketId}?source=deep-link#details`,
  );

  await expect
    .element(screen.getByLabelText("Current location"))
    .toHaveTextContent(`/en/borrow/${marketId}?source=deep-link#details`);
  await expect
    .element(screen.getByLabelText("Navigation type"))
    .toHaveTextContent("REPLACE");
});

it("redirects valid but unsupported market IDs to not-found", async function () {
  const unsupportedMarketId = `0x${"0".repeat(64)}`;
  const screen = await renderBorrowMarketDetails(
    `/en/borrow/${unsupportedMarketId}`,
  );

  await expect
    .element(screen.getByRole("heading", { name: "Not found" }))
    .toBeInTheDocument();
  await expect
    .element(screen.getByLabelText("Current location"))
    .toHaveTextContent("/en/not-found");
  await expect
    .element(screen.getByLabelText("Navigation type"))
    .toHaveTextContent("REPLACE");
});
