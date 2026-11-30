import { stakingVaultAddresses } from "@vetro-protocol/earn";
import { targetYieldVaultAddresses } from "@vetro-protocol/target-yield-earn/addresses";
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigationType,
} from "react-router";
import { expect, it } from "vitest";
import { render } from "vitest-browser-react";

import { CanonicalRoute } from "../../src/components/canonicalRoute";

const LocationProbe = function () {
  const { hash, pathname, search } = useLocation();
  const navigationType = useNavigationType();

  return (
    <>
      <h1>{`${pathname}${search}${hash}`}</h1>
      <output aria-label="Navigation type">{navigationType}</output>
    </>
  );
};

const DetailRoutes = ({
  basePath,
  values,
}: {
  basePath: string;
  values: string[];
}) => (
  <>
    <Routes>
      <Route
        element={
          <CanonicalRoute basePath={basePath} values={values}>
            {(canonicalValue) => (
              <output aria-label="Canonical value">{canonicalValue}</output>
            )}
          </CanonicalRoute>
        }
        path={`/:lang/${basePath}/:address`}
      />
      <Route element={<p>Not found</p>} path="/:lang/not-found" />
    </Routes>
    <LocationProbe />
  </>
);

const canonicalCases = [
  ...targetYieldVaultAddresses.flatMap((canonicalValue) =>
    ["lowercase", "uppercase"].map((letterCase) => ({
      address:
        letterCase === "uppercase"
          ? canonicalValue.toUpperCase()
          : canonicalValue.toLowerCase(),
      basePath: "earn/fixed-term",
      canonicalValue,
      lang: letterCase === "uppercase" ? "es" : "en",
      values: targetYieldVaultAddresses,
    })),
  ),
  ...stakingVaultAddresses.flatMap((canonicalValue) =>
    ["lowercase", "uppercase"].map((letterCase) => ({
      address:
        letterCase === "uppercase"
          ? canonicalValue.toUpperCase()
          : canonicalValue.toLowerCase(),
      basePath: "earn/variable-yield",
      canonicalValue,
      lang: letterCase === "uppercase" ? "es" : "en",
      values: stakingVaultAddresses,
    })),
  ),
];

it.each(canonicalCases)(
  "canonicalizes $basePath address $canonicalValue in $lang",
  async function ({ address, basePath, canonicalValue, lang, values }) {
    const screen = await render(
      <MemoryRouter
        initialEntries={[
          `/${lang}/${basePath}/${address}?tab=positions#activity`,
        ]}
      >
        <DetailRoutes basePath={basePath} values={values} />
      </MemoryRouter>,
    );

    await expect
      .element(
        screen.getByRole("heading", {
          exact: true,
          name: `/${lang}/${basePath}/${canonicalValue}?tab=positions#activity`,
        }),
      )
      .toBeInTheDocument();
    await expect
      .element(screen.getByLabelText("Canonical value"))
      .toHaveTextContent(canonicalValue);
    await expect
      .element(screen.getByLabelText("Navigation type"))
      .toHaveTextContent("REPLACE");
  },
);

it("redirects an unknown address to not found", async function () {
  const basePath = "earn/variable-yield";
  const screen = await render(
    <MemoryRouter
      initialEntries={[
        `/en/${basePath}/0x0000000000000000000000000000000000000000`,
      ]}
    >
      <DetailRoutes basePath={basePath} values={stakingVaultAddresses} />
    </MemoryRouter>,
  );

  await expect
    .element(screen.getByRole("heading", { name: "/en/not-found" }))
    .toBeInTheDocument();
  await expect
    .element(screen.getByLabelText("Navigation type"))
    .toHaveTextContent("REPLACE");
});
