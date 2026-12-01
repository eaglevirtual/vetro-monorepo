import { stakingVaultAddresses } from "@vetro-protocol/earn";
import { marketIds } from "@vetro-protocol/morpho-blue-market";
import { targetYieldVaultAddresses } from "@vetro-protocol/target-yield-earn/addresses";
import { defaultPage, LanguageRouting } from "appRouting";
import { AnalyticsTracker } from "components/analyticsTracker";
import { AppLayout, MainContent } from "components/base/appLayout";
import { AppViewport } from "components/base/appViewport";
import { ErrorBoundary } from "components/base/errorBoundary";
import { CanonicalRoute } from "components/canonicalRoute";
import { GeoRestrictionRibbon } from "components/geoRestrictionRibbon";
import { Header } from "components/header";
import { PageViewScope } from "components/pageViewScope";
import { ReloadOnNewVersion } from "components/reloadOnNewVersion";
import { usePageView } from "hooks/usePageView";
import { I18nInitializer } from "i18n/config";
import { normalizePath } from "i18n/path";
import { NuqsAdapter } from "nuqs/adapters/react-router/v8";
import { Analytics } from "pages/analytics";
import { Borrow } from "pages/borrow";
import { BorrowMarketDetails } from "pages/borrowMarketDetails";
import { Bridge } from "pages/bridge";
import { Contact } from "pages/contact";
import { Earn } from "pages/earn";
import { ErrorPage } from "pages/errorPage";
import { Faq } from "pages/faq";
import { Liquidity } from "pages/liquidity";
import { NotFound } from "pages/notFound";
import { Swap } from "pages/swap";
import { VeVetro } from "pages/veVetro";
import { VeVetroClaim } from "pages/veVetroClaim";
import { type ReactNode, Suspense } from "react";
import {
  BrowserRouter,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
} from "react-router";
import { featureFlags } from "utils/featureFlags";
import { isGeoRestricted } from "utils/geoRestriction";
import { lazyWithReload } from "utils/lazyWithReload";

const analyticsEnabled =
  !!import.meta.env.VITE_ANALYTICS_URL &&
  !!import.meta.env.VITE_ANALYTICS_WEBSITE_ID;

const AppNotifications = lazyWithReload(() =>
  import("components/appNotifications").then((m) => ({
    default: m.AppNotifications,
  })),
);

const FixedTermEarnDetails = lazyWithReload(() =>
  import("pages/fixedTermEarnDetails").then((m) => ({
    default: m.FixedTermEarnDetails,
  })),
);

const VariableYieldEarnDetails = lazyWithReload(() =>
  import("pages/variableYieldEarnDetails").then((m) => ({
    default: m.VariableYieldEarnDetails,
  })),
);

const PageView = function ({ children }: { children: ReactNode }) {
  usePageView();
  return children;
};

/**
 * Two nested ErrorBoundaries handle errors at different stages:
 * - Outer: catches errors before translations load (Header, I18nInitializer) — ErrorPage renders without i18n
 * - Inner: catches page-level errors after translations are available — ErrorPage can use translated strings
 *
 * The inner ErrorBoundary is keyed by the language-independent path so
 * changing languages preserves the current page state.
 */
function LanguageRoutes() {
  const { pathname } = useLocation();

  return (
    <PageViewScope>
      <ErrorBoundary
        fallback={
          <MainContent>
            <ErrorPage />
          </MainContent>
        }
      >
        {isGeoRestricted() && <GeoRestrictionRibbon />}
        <Header />
        <I18nInitializer />
        <ErrorBoundary
          fallback={
            <MainContent>
              <ErrorPage />
            </MainContent>
          }
          key={normalizePath(pathname)}
        >
          <Routes>
            <Route element={<Navigate replace to={defaultPage} />} index />
            <Route
              element={
                <AppLayout>
                  <Outlet />
                </AppLayout>
              }
            >
              <Route
                element={
                  <PageView>
                    <Swap />
                  </PageView>
                }
                path="swap"
              />
              <Route
                element={
                  <PageView>
                    <Earn />
                  </PageView>
                }
                path="earn"
              />
              {featureFlags.fixedTermYield && (
                <Route
                  element={
                    <CanonicalRoute
                      basePath="earn/fixed-term"
                      values={targetYieldVaultAddresses}
                    >
                      {(stakingVaultAddress) => (
                        <Suspense>
                          <PageView>
                            <FixedTermEarnDetails
                              stakingVaultAddress={stakingVaultAddress}
                            />
                          </PageView>
                        </Suspense>
                      )}
                    </CanonicalRoute>
                  }
                  path="earn/fixed-term/:address"
                />
              )}
              <Route
                element={
                  <CanonicalRoute
                    basePath="earn/variable-yield"
                    values={stakingVaultAddresses}
                  >
                    {(stakingVaultAddress) => (
                      <Suspense>
                        <PageView>
                          <VariableYieldEarnDetails
                            stakingVaultAddress={stakingVaultAddress}
                          />
                        </PageView>
                      </Suspense>
                    )}
                  </CanonicalRoute>
                }
                path="earn/variable-yield/:address"
              />
              <Route
                element={
                  <PageView>
                    <Borrow />
                  </PageView>
                }
                path="borrow"
              />
              <Route
                element={
                  <CanonicalRoute
                    basePath="borrow"
                    param="marketId"
                    values={marketIds}
                  >
                    {(marketId) => (
                      <PageView>
                        <BorrowMarketDetails marketId={marketId} />
                      </PageView>
                    )}
                  </CanonicalRoute>
                }
                path="borrow/:marketId"
              />
              <Route
                element={
                  <PageView>
                    <Bridge />
                  </PageView>
                }
                path="bridge"
              />
              <Route
                element={
                  <PageView>
                    <Liquidity />
                  </PageView>
                }
                path="liquidity"
              />
              <Route
                element={
                  <PageView>
                    <Analytics />
                  </PageView>
                }
                path="analytics"
              />
              <Route
                element={
                  <PageView>
                    <Faq />
                  </PageView>
                }
                path="faq"
              />
              <Route
                element={
                  <PageView>
                    <Contact />
                  </PageView>
                }
                path="contact"
              />
              {featureFlags.veVetro && (
                <>
                  <Route element={<VeVetro />} path="vevetro" />
                  <Route
                    element={
                      <PageView>
                        <VeVetroClaim />
                      </PageView>
                    }
                    path="vevetro/claim"
                  />
                </>
              )}
            </Route>
            <Route
              element={
                <MainContent>
                  <PageView>
                    <NotFound />
                  </PageView>
                </MainContent>
              }
              path="*"
            />
          </Routes>
        </ErrorBoundary>
        <Suspense>
          <AppNotifications />
        </Suspense>
      </ErrorBoundary>
    </PageViewScope>
  );
}

export const App = () => (
  <BrowserRouter>
    <NuqsAdapter>
      {analyticsEnabled && <AnalyticsTracker />}
      <ReloadOnNewVersion />
      <AppViewport>
        <LanguageRouting languageRoutes={<LanguageRoutes />} />
      </AppViewport>
    </NuqsAdapter>
  </BrowserRouter>
);
