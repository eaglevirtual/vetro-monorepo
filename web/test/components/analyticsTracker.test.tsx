import { lazy, Suspense, useState } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";

import { LanguageRouting } from "../../src/appRouting";
import {
  AnalyticsTracker,
  useDeferPageView,
} from "../../src/components/analyticsTracker";
import { CanonicalRoute } from "../../src/components/canonicalRoute";

vi.mock("wagmi", () => ({
  useAccountEffect: vi.fn(),
}));

const getTrackedUrls = (track: ReturnType<typeof vi.fn>) =>
  track.mock.calls
    .map(([payload]) =>
      typeof payload === "function" ? payload({}).url : undefined,
    )
    .filter((url) => typeof url === "string");

const LazyPageContent = () => <p>Lazy page</p>;

const LazyPage = lazy(() => Promise.resolve({ default: LazyPageContent }));

const DeferredDecisionRoute = function () {
  const [decision, setDecision] = useState<"loading" | "claim" | "list">(
    "loading",
  );
  useDeferPageView(decision === "loading");

  if (decision === "claim") {
    return <Navigate replace to="/en/vevetro/claim" />;
  }

  if (decision === "list") {
    return <p>veVETRO list</p>;
  }

  return (
    <>
      <button onClick={() => setDecision("claim")} type="button">
        Resolve to claim
      </button>
      <button onClick={() => setDecision("list")} type="button">
        Resolve to list
      </button>
      <Link to="/en/other">Leave while loading</Link>
    </>
  );
};

const ToggleDeferralRoute = function () {
  const [isDeferred, setIsDeferred] = useState(false);
  useDeferPageView(isDeferred);

  return (
    <>
      <button onClick={() => setIsDeferred(!isDeferred)} type="button">
        {isDeferred ? "Resume page view" : "Defer page view"}
      </button>
      <Link to="/en/other">Leave</Link>
    </>
  );
};

beforeEach(function () {
  window.history.replaceState(null, "", "/");
});

afterEach(function () {
  window.history.replaceState(null, "", "/");
  Reflect.deleteProperty(window, "umami");
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("tracks plain navigation, including returning to a URL", async function () {
  const track = vi.fn();
  Reflect.set(window, "umami", { track });
  window.history.replaceState(null, "", "/en/first");

  const screen = await render(
    <BrowserRouter>
      <AnalyticsTracker>
        <Routes>
          <Route
            element={<Link to="/en/second">Next page</Link>}
            path="/:lang/first"
          />
          <Route
            element={<Link to="/en/first">Back to first</Link>}
            path="/:lang/second"
          />
        </Routes>
      </AnalyticsTracker>
    </BrowserRouter>,
  );

  await vi.waitFor(function () {
    expect(getTrackedUrls(track)).toEqual(["/first"]);
  });

  await screen.getByRole("link", { name: "Next page" }).click();

  await vi.waitFor(function () {
    expect(getTrackedUrls(track)).toEqual(["/first", "/second"]);
  });

  await screen.getByRole("link", { name: "Back to first" }).click();

  await vi.waitFor(function () {
    expect(getTrackedUrls(track)).toEqual(["/first", "/second", "/first"]);
  });
});

it("tracks only the target of a Navigate redirect", async function () {
  const track = vi.fn();
  Reflect.set(window, "umami", { track });
  window.history.replaceState(null, "", "/en/old");

  await render(
    <BrowserRouter>
      <AnalyticsTracker>
        <Routes>
          <Route
            element={<Navigate replace to="/en/target" />}
            path="/:lang/old"
          />
          <Route element={<p>Target page</p>} path="/:lang/target" />
        </Routes>
      </AnalyticsTracker>
    </BrowserRouter>,
  );

  await vi.waitFor(function () {
    expect(getTrackedUrls(track)).toEqual(["/target"]);
  });
});

it("tracks a return to the same page through a redirect", async function () {
  const track = vi.fn();
  Reflect.set(window, "umami", { track });
  window.history.replaceState(null, "", "/en/vevetro/claim");

  const screen = await render(
    <BrowserRouter>
      <AnalyticsTracker>
        <Routes>
          <Route
            element={<Link to="/en/vevetro">Return to landing</Link>}
            path="/:lang/vevetro/claim"
          />
          <Route
            element={<Navigate replace to="/en/vevetro/claim" />}
            path="/:lang/vevetro"
          />
        </Routes>
      </AnalyticsTracker>
    </BrowserRouter>,
  );

  await vi.waitFor(function () {
    expect(getTrackedUrls(track)).toEqual(["/vevetro/claim"]);
  });
  await screen.getByRole("link", { name: "Return to landing" }).click();
  await vi.waitFor(function () {
    expect(getTrackedUrls(track)).toEqual(["/vevetro/claim", "/vevetro/claim"]);
  });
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
    window.history.replaceState(null, "", "/en/start");

    const screen = await render(
      <BrowserRouter>
        <AnalyticsTracker>
          <LanguageRouting
            languageRoutes={
              <Routes>
                <Route
                  element={<Link to={entry}>Open entry</Link>}
                  path="start"
                />
                <Route
                  element={
                    <CanonicalRoute
                      basePath="borrow"
                      param="marketId"
                      values={[]}
                    >
                      {() => <p>Borrow market</p>}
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
                      {() => <p>Earn vault</p>}
                    </CanonicalRoute>
                  }
                  path="earn/variable-yield/:address"
                />
                <Route element={<p>Not found</p>} path="not-found" />
                <Route element={<p>Swap</p>} path="swap" />
              </Routes>
            }
          />
        </AnalyticsTracker>
      </BrowserRouter>,
    );

    await vi.waitFor(function () {
      expect(getTrackedUrls(track)).toEqual(["/start"]);
    });
    await screen.getByRole("link", { name: "Open entry" }).click();
    await vi.waitFor(function () {
      expect(getTrackedUrls(track)).toEqual(["/start", expected]);
    });
  },
);

it("does not count a language switch as another page view", async function () {
  const track = vi.fn();
  Reflect.set(window, "umami", { track });
  window.history.replaceState(null, "", "/en/first");

  const screen = await render(
    <BrowserRouter>
      <AnalyticsTracker>
        <Routes>
          <Route
            element={
              <>
                <Link to="/es/first">Switch language</Link>
                <Link to="/es/second">Next page</Link>
              </>
            }
            path="/:lang/first"
          />
          <Route element={<p>Second page</p>} path="/:lang/second" />
        </Routes>
      </AnalyticsTracker>
    </BrowserRouter>,
  );

  await vi.waitFor(function () {
    expect(getTrackedUrls(track)).toEqual(["/first"]);
  });
  await screen.getByRole("link", { name: "Switch language" }).click();
  await screen.getByRole("link", { name: "Next page" }).click();
  await vi.waitFor(function () {
    expect(getTrackedUrls(track)).toEqual(["/first", "/second"]);
  });
});

it("tracks only the target of a lazy route redirect outside Suspense", async function () {
  const track = vi.fn();
  Reflect.set(window, "umami", { track });
  window.history.replaceState(null, "", "/en/earn/variable-yield/unknown");

  await render(
    <BrowserRouter>
      <AnalyticsTracker>
        <Routes>
          <Route
            element={
              <CanonicalRoute
                basePath="earn/variable-yield"
                values={["0x0000000000000000000000000000000000000001"]}
              >
                {() => (
                  <Suspense>
                    <LazyPage />
                  </Suspense>
                )}
              </CanonicalRoute>
            }
            path="/:lang/earn/variable-yield/:address"
          />
          <Route element={<p>Not found</p>} path="/:lang/not-found" />
        </Routes>
      </AnalyticsTracker>
    </BrowserRouter>,
  );

  await vi.waitFor(function () {
    expect(getTrackedUrls(track)).toEqual(["/not-found"]);
  });
});

it("tracks only the claim destination after a deferred decision", async function () {
  const track = vi.fn();
  Reflect.set(window, "umami", { track });
  window.history.replaceState(null, "", "/en/vevetro");

  const screen = await render(
    <BrowserRouter>
      <AnalyticsTracker>
        <Routes>
          <Route element={<DeferredDecisionRoute />} path="/:lang/vevetro" />
          <Route element={<p>Claim page</p>} path="/:lang/vevetro/claim" />
        </Routes>
      </AnalyticsTracker>
    </BrowserRouter>,
  );

  await screen.getByRole("button", { name: "Resolve to claim" }).click();

  await vi.waitFor(function () {
    expect(getTrackedUrls(track)).toEqual(["/vevetro/claim"]);
  });
});

it("tracks the list page after a deferred decision resolves to list", async function () {
  const track = vi.fn();
  Reflect.set(window, "umami", { track });
  window.history.replaceState(null, "", "/en/vevetro");

  const screen = await render(
    <BrowserRouter>
      <AnalyticsTracker>
        <Routes>
          <Route element={<DeferredDecisionRoute />} path="/:lang/vevetro" />
        </Routes>
      </AnalyticsTracker>
    </BrowserRouter>,
  );

  await screen.getByRole("button", { name: "Resolve to list" }).click();

  await vi.waitFor(function () {
    expect(getTrackedUrls(track)).toEqual(["/vevetro"]);
  });
});

it("does not track the same URL again when page-view deferral toggles", async function () {
  const track = vi.fn();
  Reflect.set(window, "umami", { track });
  window.history.replaceState(null, "", "/en/vevetro");

  const screen = await render(
    <BrowserRouter>
      <AnalyticsTracker>
        <Routes>
          <Route element={<ToggleDeferralRoute />} path="/:lang/vevetro" />
          <Route element={<p>Other page</p>} path="/:lang/other" />
        </Routes>
      </AnalyticsTracker>
    </BrowserRouter>,
  );

  await vi.waitFor(function () {
    expect(getTrackedUrls(track)).toEqual(["/vevetro"]);
  });

  await screen.getByRole("button", { name: "Defer page view" }).click();
  await screen.getByRole("button", { name: "Resume page view" }).click();
  await screen.getByRole("link", { name: "Leave" }).click();

  await vi.waitFor(function () {
    expect(getTrackedUrls(track)).toEqual(["/vevetro", "/other"]);
  });
});

it("does not track page views when analytics is disabled", async function () {
  const track = vi.fn();
  Reflect.set(window, "umami", { track });
  window.history.replaceState(null, "", "/en/first");

  const screen = await render(
    <BrowserRouter>
      <AnalyticsTracker enabled={false}>
        <Routes>
          <Route element={<p>First page</p>} path="/:lang/first" />
        </Routes>
      </AnalyticsTracker>
    </BrowserRouter>,
  );

  await expect.element(screen.getByText("First page")).toBeVisible();
  await new Promise<void>((resolve) => queueMicrotask(resolve));

  expect(track).not.toHaveBeenCalled();
});

it("tracks the destination when a page unmounts while deferring", async function () {
  const track = vi.fn();
  Reflect.set(window, "umami", { track });
  window.history.replaceState(null, "", "/en/vevetro");

  const screen = await render(
    <BrowserRouter>
      <AnalyticsTracker>
        <Routes>
          <Route element={<DeferredDecisionRoute />} path="/:lang/vevetro" />
          <Route element={<p>Other page</p>} path="/:lang/other" />
        </Routes>
      </AnalyticsTracker>
    </BrowserRouter>,
  );

  await screen.getByRole("link", { name: "Leave while loading" }).click();

  await vi.waitFor(function () {
    expect(getTrackedUrls(track)).toEqual(["/other"]);
  });
});
