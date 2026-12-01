import { ErrorBoundary } from "components/base/errorBoundary";
import { PageViewScope } from "components/pageViewScope";
import { usePageView } from "hooks/usePageView";
import { normalizePath } from "i18n/path";
import { useEffect, useRef } from "react";
import {
  MemoryRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";

import { LanguageRouting } from "../../src/appRouting";
import { CanonicalRoute } from "../../src/components/canonicalRoute";
import { ErrorPage } from "../../src/pages/errorPage";

const { isReloadingForNewBuild } = vi.hoisted(() => ({
  isReloadingForNewBuild: vi.fn(() => false),
}));

vi.mock("utils/reloadForNewBuild", () => ({
  isReloadingForNewBuild,
}));

const getTrackedUrls = (track: ReturnType<typeof vi.fn>) =>
  track.mock.calls.map(([payload]) => payload({}).url);

const Page = function ({ isReady = true }: { isReady?: boolean }) {
  usePageView(isReady);
  return <p>Page</p>;
};

const PageWithError = function ({ hasError }: { hasError: boolean }) {
  usePageView();
  return hasError ? <ErrorPage /> : <p>Page</p>;
};

const CrashingPage = function ({ crash }: { crash: boolean }) {
  usePageView();
  if (crash) {
    throw new Error("Page crashed");
  }
  return <p>Page</p>;
};

const DecisionPage = function ({ redirect }: { redirect: boolean }) {
  usePageView(false);
  return redirect ? (
    <Navigate replace to="/en/vevetro/claim" />
  ) : (
    <p>Loading</p>
  );
};

const NavigateTo = function ({ to }: { to?: string }) {
  const navigate = useNavigate();
  const previousTo = useRef<string | undefined>(undefined);

  useEffect(
    function navigateWhenRequested() {
      if (to && previousTo.current !== to) {
        previousTo.current = to;
        navigate(to);
      }
    },
    [navigate, to],
  );
  return null;
};

const CurrentPath = function () {
  const { pathname } = useLocation();
  return <output aria-label="Current path">{pathname}</output>;
};

const ScopedRedirectRoutes = function () {
  const { pathname } = useLocation();

  return (
    <PageViewScope>
      <ErrorBoundary fallback={<ErrorPage />} key={normalizePath(pathname)}>
        <Routes>
          <Route element={<Page />} path="/:lang/vevetro/claim" />
          <Route
            element={<Navigate replace to="/en/vevetro/claim" />}
            path="/:lang/vevetro"
          />
        </Routes>
      </ErrorBoundary>
    </PageViewScope>
  );
};

beforeEach(function () {
  isReloadingForNewBuild.mockReturnValue(false);
});

afterEach(function () {
  Reflect.deleteProperty(window, "umami");
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("tracks a page once per mount", async function () {
  const track = vi.fn();
  Reflect.set(window, "umami", { track });

  const screen = await render(
    <MemoryRouter initialEntries={["/en/swap"]}>
      <Page />
    </MemoryRouter>,
  );

  expect(getTrackedUrls(track)).toEqual(["/swap"]);
  await screen.rerender(
    <MemoryRouter initialEntries={["/en/swap"]}>
      <Page />
    </MemoryRouter>,
  );
  expect(getTrackedUrls(track)).toEqual(["/swap"]);
});

it("does not track an error page at the language root", async function () {
  const track = vi.fn();
  Reflect.set(window, "umami", { track });

  await render(
    <MemoryRouter initialEntries={["/en"]}>
      <ErrorPage />
    </MemoryRouter>,
  );

  expect(track).not.toHaveBeenCalled();
});

it("tracks only the target of a redirect", async function () {
  const track = vi.fn();
  Reflect.set(window, "umami", { track });

  await render(
    <MemoryRouter initialEntries={["/en/old"]}>
      <Routes>
        <Route
          element={<Navigate replace to="/en/target" />}
          path="/:lang/old"
        />
        <Route element={<Page />} path="/:lang/target" />
      </Routes>
    </MemoryRouter>,
  );

  expect(getTrackedUrls(track)).toEqual(["/target"]);
});

it("does not double-count an inline error after the page view", async function () {
  const track = vi.fn();
  Reflect.set(window, "umami", { track });

  const screen = await render(
    <MemoryRouter initialEntries={["/en/first"]}>
      <PageViewScope>
        <PageWithError hasError={false} />
      </PageViewScope>
    </MemoryRouter>,
  );
  expect(getTrackedUrls(track)).toEqual(["/first"]);

  await screen.rerender(
    <MemoryRouter initialEntries={["/en/first"]}>
      <PageViewScope>
        <PageWithError hasError />
      </PageViewScope>
    </MemoryRouter>,
  );
  expect(getTrackedUrls(track)).toEqual(["/first"]);
  await expect.element(screen.getByText("Something went wrong")).toBeVisible();
});

it.each([true, false])(
  "counts exactly once when a page crashes (initial crash: %s)",
  async function (initialCrash) {
    const track = vi.fn();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    Reflect.set(window, "umami", { track });
    const tree = (crash: boolean) => (
      <MemoryRouter initialEntries={["/en/swap"]}>
        <PageViewScope>
          <ErrorBoundary fallback={<ErrorPage />}>
            <CrashingPage crash={crash} />
          </ErrorBoundary>
        </PageViewScope>
      </MemoryRouter>
    );

    const screen = await render(tree(initialCrash));
    expect(getTrackedUrls(track)).toEqual(["/swap"]);
    if (!initialCrash) {
      await screen.rerender(tree(true));
    }

    await expect
      .element(screen.getByText("Something went wrong"))
      .toBeVisible();
    expect(getTrackedUrls(track)).toEqual(["/swap"]);
  },
);

it("does not double-count when a component outside the inner boundary crashes", async function () {
  const track = vi.fn();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  Reflect.set(window, "umami", { track });
  const tree = (crash: boolean) => (
    <MemoryRouter initialEntries={["/en/swap"]}>
      <PageViewScope>
        <ErrorBoundary fallback={<ErrorPage />}>
          <CrashingPage crash={crash} />
          <ErrorBoundary fallback={<ErrorPage />}>
            <Page />
          </ErrorBoundary>
        </ErrorBoundary>
      </PageViewScope>
    </MemoryRouter>
  );

  const screen = await render(tree(false));
  expect(getTrackedUrls(track)).toEqual(["/swap"]);
  await screen.rerender(tree(true));
  await expect.element(screen.getByText("Something went wrong")).toBeVisible();
  expect(getTrackedUrls(track)).toEqual(["/swap"]);
});

it("starts new scoped visits without remounting persistent components", async function () {
  const track = vi.fn();
  const onMount = vi.fn();
  Reflect.set(window, "umami", { track });
  const PersistentComponent = function () {
    useEffect(onMount, []);
    return null;
  };
  const tree = (to?: string) => (
    <MemoryRouter initialEntries={["/en/first"]}>
      <NavigateTo to={to} />
      <PageViewScope>
        <PersistentComponent />
        <Page />
      </PageViewScope>
    </MemoryRouter>
  );

  const screen = await render(tree());
  await screen.rerender(tree("/es/first"));
  expect(getTrackedUrls(track)).toEqual(["/first"]);
  await screen.rerender(tree("/es/second"));
  await screen.rerender(tree("/en/first"));
  expect(getTrackedUrls(track)).toEqual(["/first", "/second", "/first"]);
  expect(onMount).toHaveBeenCalledTimes(1);
});

it("tracks URL changes without remounting and ignores language switches", async function () {
  const track = vi.fn();
  Reflect.set(window, "umami", { track });
  const tree = (to?: string) => (
    <MemoryRouter initialEntries={["/en/first"]}>
      <NavigateTo to={to} />
      <CurrentPath />
      <Page />
    </MemoryRouter>
  );

  const screen = await render(tree());
  expect(getTrackedUrls(track)).toEqual(["/first"]);
  await screen.rerender(tree("/es/first"));
  await expect
    .element(screen.getByLabelText("Current path"))
    .toHaveTextContent("/es/first");
  expect(getTrackedUrls(track)).toEqual(["/first"]);
  await screen.rerender(tree("/es/second"));
  expect(getTrackedUrls(track)).toEqual(["/first", "/second"]);
  await screen.rerender(tree("/en/first"));
  expect(getTrackedUrls(track)).toEqual(["/first", "/second", "/first"]);
});

it.each([
  {
    entry: "/borrow/0x0000000000000000000000000000000000000000",
    expected: "/not-found",
  },
  {
    entry: "/earn/variable-yield/0x00000000000000000000000000000000000000ab",
    expected: "/earn/variable-yield/0x00000000000000000000000000000000000000AB",
  },
  { entry: "/swap", expected: "/swap" },
])(
  "tracks only the final page for an unprefixed entry $entry",
  async function ({ entry, expected }) {
    const track = vi.fn();
    vi.stubGlobal("localStorage", { getItem: () => null });
    vi.stubGlobal("navigator", { languages: ["en-US"] });
    Reflect.set(window, "umami", { track });

    await render(
      <MemoryRouter initialEntries={[entry]}>
        <LanguageRouting
          languageRoutes={
            <Routes>
              <Route
                element={
                  <CanonicalRoute
                    basePath="borrow"
                    param="marketId"
                    values={[]}
                  >
                    {() => <Page />}
                  </CanonicalRoute>
                }
                path="borrow/:marketId"
              />
              <Route
                element={
                  <CanonicalRoute
                    basePath="earn/variable-yield"
                    values={["0x00000000000000000000000000000000000000AB"]}
                  >
                    {() => <Page />}
                  </CanonicalRoute>
                }
                path="earn/variable-yield/:address"
              />
              <Route element={<Page />} path="not-found" />
              <Route element={<Page />} path="swap" />
            </Routes>
          }
        />
      </MemoryRouter>,
    );

    expect(getTrackedUrls(track)).toEqual([expected]);
  },
);

it("tracks once when readiness changes and does not retrack on later toggles", async function () {
  const track = vi.fn();
  Reflect.set(window, "umami", { track });
  const tree = (isReady: boolean) => (
    <MemoryRouter initialEntries={["/en/vevetro"]}>
      <Page isReady={isReady} />
    </MemoryRouter>
  );

  const screen = await render(tree(false));
  expect(track).not.toHaveBeenCalled();

  await screen.rerender(tree(true));
  expect(getTrackedUrls(track)).toEqual(["/vevetro"]);

  await screen.rerender(tree(false));
  await screen.rerender(tree(true));
  expect(getTrackedUrls(track)).toEqual(["/vevetro"]);
});

it("tracks only the destination when a pending page redirects", async function () {
  const track = vi.fn();
  Reflect.set(window, "umami", { track });
  const tree = (redirect: boolean) => (
    <MemoryRouter initialEntries={["/en/vevetro"]}>
      <Routes>
        <Route
          element={<DecisionPage redirect={redirect} />}
          path="/:lang/vevetro"
        />
        <Route element={<Page />} path="/:lang/vevetro/claim" />
      </Routes>
    </MemoryRouter>
  );

  const screen = await render(tree(false));
  expect(track).not.toHaveBeenCalled();
  await screen.rerender(tree(true));
  expect(getTrackedUrls(track)).toEqual(["/vevetro/claim"]);
});

it("does not track during a reload for a new build", async function () {
  const track = vi.fn();
  Reflect.set(window, "umami", { track });
  isReloadingForNewBuild.mockReturnValue(true);

  await render(
    <MemoryRouter initialEntries={["/en/swap"]}>
      <Page />
    </MemoryRouter>,
  );

  expect(track).not.toHaveBeenCalled();
});

it("does not track a language switch as another page view", async function () {
  const track = vi.fn();
  Reflect.set(window, "umami", { track });
  const tree = (to?: string) => (
    <MemoryRouter initialEntries={["/en/first"]}>
      <NavigateTo to={to} />
      <CurrentPath />
      <Routes>
        <Route element={<Page />} path="/:lang/first" />
      </Routes>
    </MemoryRouter>
  );

  const screen = await render(tree());
  expect(getTrackedUrls(track)).toEqual(["/first"]);
  await screen.rerender(tree("/es/first"));
  await expect
    .element(screen.getByLabelText("Current path"))
    .toHaveTextContent("/es/first");
  expect(getTrackedUrls(track)).toEqual(["/first"]);
});

it("tracks a return to the same page through a redirect", async function () {
  const track = vi.fn();
  Reflect.set(window, "umami", { track });
  const tree = (to?: string) => (
    <MemoryRouter initialEntries={["/en/vevetro/claim"]}>
      <NavigateTo to={to} />
      <ScopedRedirectRoutes />
    </MemoryRouter>
  );

  const screen = await render(tree());
  expect(getTrackedUrls(track)).toEqual(["/vevetro/claim"]);
  await screen.rerender(tree("/en/vevetro"));
  expect(getTrackedUrls(track)).toEqual(["/vevetro/claim", "/vevetro/claim"]);
});
